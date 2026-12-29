// The application interfaces of Nextcloud that a fixture needs: files by WebDAV, shares by OCS.
import { reasonOf } from "./errors.ts";
import { mappingOf, textOf, type Mapping } from "./settings.ts";

/** One account of one application. */
export type Access = Readonly<{ url: string; user: string; password: string }>;

/**
 * How a request that changes something ended. `uncertain`: the application gave no clear answer, so the
 * change may have been made, and what it created cannot be identified.
 */
export type Write<T> =
  | Readonly<{ kind: "done"; value: T }>
  | Readonly<{ kind: "refused"; reason: string }>
  | Readonly<{ kind: "uncertain"; reason: string }>;

/** A document that was created here. `etag` identifies the version, so a later one is never mistaken for it. */
export type StoredDocument = Readonly<{
  name: string;
  fileId: string;
  etag: string;
}>;

/** A share as its recipient has it: the application it comes from, and its id there. */
export type ReceivedShare = Readonly<{
  id: string;
  remote: string;
  remoteId: string;
}>;

const request = (
  { url, user, password }: Access,
  path: string,
  { headers, ...init }: RequestInit = {},
): Promise<Response> =>
  fetch(new URL(path, url), {
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
    ...init,
    headers: {
      Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
      "OCS-APIRequest": "true",
      ...headers,
    },
  });

const documentPath = ({ user }: Access, name: string) =>
  `remote.php/dav/files/${encodeURIComponent(user)}/${encodeURIComponent(name)}`;

const ocsPath = (path: string) =>
  `ocs/v2.php/apps/files_sharing/api/v1/${path}?format=json`;

const where = ({ url, user }: Access) => `${user} at ${url}`;

async function ocsData(response: Response): Promise<unknown> {
  const body = mappingOf("The OCS answer", await response.json());
  return mappingOf("ocs", body.ocs).data;
}

/** The reason that Nextcloud states, if any. */
async function statedReason(response: Response): Promise<string> {
  const body = await response.text();
  const [, message] =
    /"message":"((?:[^"\\]|\\.)*)"/.exec(body) ??
    /<s:message>([^<]*)</.exec(body) ??
    [];
  return message ? `${response.status}, ${message}` : `${response.status}`;
}

/** Sends a request that changes something. `read` takes from the answer what identifies the change. */
async function write<T>(
  send: () => Promise<Response>,
  read: (response: Response) => Promise<T> | T,
): Promise<Write<T>> {
  try {
    const response = await send();
    if (response.ok) return { kind: "done", value: await read(response) };
    return {
      kind: response.status < 500 ? "refused" : "uncertain",
      reason: `it answers ${await statedReason(response)}`,
    };
  } catch (cause) {
    return { kind: "uncertain", reason: reasonOf(cause) };
  }
}

export async function hasDocument(
  access: Access,
  name: string,
): Promise<boolean> {
  const { ok, status } = await request(access, documentPath(access, name), {
    method: "HEAD",
  });
  if (ok) return true;
  if (status === 404) return false;
  throw new Error(`Cannot look for ${name} of ${where(access)}: ${status}`);
}

/** Refused when there already is a document of this name. */
export const createDocument = (
  access: Access,
  name: string,
  content: Uint8Array<ArrayBuffer>,
): Promise<Write<StoredDocument>> =>
  write(
    () =>
      request(access, documentPath(access, name), {
        method: "PUT",
        headers: { "If-None-Match": "*" },
        body: content,
      }),
    ({ headers }) => ({
      name,
      fileId: textOf("OC-FileId", headers.get("OC-FileId")),
      etag: textOf("ETag", headers.get("ETag")),
    }),
  );

/** Refused when the document is no longer the version that was created. It does not go to the trash. */
export const deleteDocument = (
  access: Access,
  { name, etag }: StoredDocument,
): Promise<Write<undefined>> =>
  write(
    () =>
      request(access, documentPath(access, name), {
        method: "DELETE",
        headers: { "If-Match": etag, "X-NC-Skip-Trashbin": "true" },
      }),
    () => undefined,
  );

/** Under which address the application presents itself to others. It need not be the one it is reached by here. */
export async function federationAddress({
  url,
}: Pick<Access, "url">): Promise<string> {
  const response = await fetch(new URL("ocm-provider/", url), {
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(
      `${url} does not say how to share with it: ${response.status}`,
    );
  const { enabled, endPoint } = mappingOf(
    `What ${url} says about sharing`,
    await response.json(),
  );
  if (enabled !== true) throw new Error(`${url} does not take part in sharing`);
  return textOf(`The endPoint of ${url}`, endPoint).replace(
    /(?:\/index\.php)?\/ocm\/?$/,
    "",
  );
}

const federatedShare = "6";
const readOnly = "1";

/** Shares a document with an account of another application, and returns the id of the share. */
export const createShare = (
  access: Access,
  { name }: StoredDocument,
  recipient: string,
): Promise<Write<string>> =>
  write(
    () =>
      request(access, ocsPath("shares"), {
        method: "POST",
        body: new URLSearchParams({
          path: `/${name}`,
          shareType: federatedShare,
          shareWith: recipient,
          permissions: readOnly,
        }),
      }),
    async (response) =>
      idOf("share", mappingOf("The share", await ocsData(response)).id),
  );

/** Also withdraws it from the recipient, whose application is told. */
export const deleteShare = (
  access: Access,
  id: string,
): Promise<Write<undefined>> =>
  write(
    () =>
      request(access, ocsPath(`shares/${encodeURIComponent(id)}`), {
        method: "DELETE",
      }),
    () => undefined,
  );

function idOf(what: string, value: unknown): string {
  if (typeof value === "number") return String(value);
  return textOf(`The id of the ${what}`, value);
}

const receivedShare = (share: Mapping): ReceivedShare => ({
  id: idOf("received share", share.id),
  remote: textOf("remote", share.remote).replace(/\/+$/, ""),
  remoteId: idOf("share at its origin", share.remote_id),
});

export async function receivedShares(
  access: Access,
  which: "pending" | "accepted",
): Promise<readonly ReceivedShare[]> {
  const path = which === "pending" ? "remote_shares/pending" : "remote_shares";
  const response = await request(access, ocsPath(path));
  if (!response.ok)
    throw new Error(
      `Cannot read the ${which} shares of ${where(access)}: ${await statedReason(response)}`,
    );
  const shares = await ocsData(response);
  if (!Array.isArray(shares))
    throw new Error(`The ${which} shares of ${where(access)} are not a list`);
  return shares.map((share) =>
    receivedShare(mappingOf("A received share", share)),
  );
}
