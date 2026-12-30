// Shares between accounts of different applications, by the sharing interface of Nextcloud. Only reads them.
import { type Federation, type Reader } from "./access.ts";
import { baseAddress } from "./applications.ts";
import { jsonOf, readToEnd, send, statusOf } from "./http.ts";
import { mappingOf, textOf } from "./settings.ts";

/** A share as its recipient has it. `remote` and `remoteId` are the application it comes from, and its id there. */
export type ReceivedShare = Readonly<{
  id: string;
  remote: string;
  remoteId: string;
  /** Whose document it is, in the application it comes from. */
  owner: string;
  /** What the document is called there. */
  name: string;
  state: "pending" | "accepted";
  /** Where the recipient has it. Has no meaning before it is accepted. */
  path: string;
}>;

/** What the application answers to one request of an account. Throws unless it says that it succeeded. */
async function answerTo(reader: Reader, path: string): Promise<unknown> {
  const response = await reader.read(
    `ocs/v2.php/apps/files_sharing/api/v1/${path}?format=json`,
  );
  if (!response.ok)
    throw new Error(`${response.url} answers ${await statusOf(response)}`);
  const answer = mappingOf("The OCS answer", await jsonOf(response));
  return mappingOf("ocs", answer.ocs).data;
}

/** Ids are published, so nothing else that is answered in their place is taken for one. */
function idOf(what: string, value: unknown): string {
  const id = String(value);
  if (!/^\d+$/.test(id)) throw new Error(`The id of the ${what} is no number`);
  return id;
}

/** How others share with the account `user` at `url`. Empty if the application takes no part in sharing. */
export async function federationAt(
  url: string,
  user: string,
): Promise<Partial<Federation>> {
  const response = await send(new URL("ocm-provider/", url));
  if (!response.ok)
    throw new Error(`${response.url} answers ${await statusOf(response)}`);
  const { enabled, endPoint } = mappingOf(
    `What ${url} says about sharing`,
    await jsonOf(response),
  );
  if (enabled !== true) return {};
  const what = `The endPoint of ${url}`;
  const address = textOf(what, endPoint).replace(
    /(?:\/index\.php)?\/ocm\/?$/,
    "",
  );
  const host = baseAddress(what, address).replace(/^https:\/\/|\/$/g, "");
  return { federatedId: `${user}@${host}` };
}

/** The answer also contains the secret that opens the document, so only what is stated here is taken from it. */
export async function receivedShares(
  recipient: Reader,
  state: ReceivedShare["state"],
): Promise<readonly ReceivedShare[]> {
  const shares = await answerTo(
    recipient,
    state === "pending" ? "remote_shares/pending" : "remote_shares",
  );
  if (!Array.isArray(shares))
    throw new Error(`The ${state} shares of ${recipient.name} are not a list`);
  return shares.map((value) => {
    const share = mappingOf("A received share", value);
    return {
      id: idOf("received share", share.id),
      remote: baseAddress("remote", share.remote).replace(/\/$/, ""),
      remoteId: idOf("share at its origin", share.remote_id),
      owner: textOf("owner", share.owner),
      name: textOf("name", share.name).replace(/^\//, ""),
      state,
      path: textOf("mountpoint", share.mountpoint),
    };
  });
}

/** What came of reading a document. `unanswered`: there was no answer, or not all of it. */
export type DocumentRead =
  | Readonly<{ kind: "answered"; status: number }>
  | Readonly<{ kind: "unanswered"; message: string }>;

/** Reads the document to its end. The recipient's application gets it from the one it comes from. */
export async function readDocument(
  recipient: Reader,
  { path }: ReceivedShare,
): Promise<DocumentRead> {
  const file = path.split("/").filter(Boolean).map(encodeURIComponent);
  try {
    const response = await recipient.read(
      [
        "remote.php/dav/files",
        encodeURIComponent(recipient.user),
        ...file,
      ].join("/"),
    );
    await readToEnd(response);
    return { kind: "answered", status: response.status };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return { kind: "unanswered", message };
  }
}
