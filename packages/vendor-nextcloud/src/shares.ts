// Shares between accounts of different applications, by the sharing interface of Nextcloud.
import {
  requestAs,
  where,
  type Access,
  type Account,
  type Federation,
} from "./access.ts";
import { baseAddress } from "./applications.ts";
import { jsonOf, send, statusOf } from "./http.ts";
import { mappingOf, textOf } from "./settings.ts";

/** A share as its recipient has it: the application it comes from, and its id there. */
export type ReceivedShare = Readonly<{
  id: string;
  remote: string;
  remoteId: string;
}>;

/** What the application answers to one request of an account. Throws unless it says that it succeeded. */
async function answerTo(
  access: Access,
  path: string,
  init?: RequestInit,
): Promise<unknown> {
  const response = await requestAs(
    access,
    `ocs/v2.php/apps/files_sharing/api/v1/${path}?format=json`,
    init,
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
  const federationAddress = baseAddress(what, address).replace(/\/$/, "");
  return {
    federationAddress,
    federatedId: `${user}@${federationAddress.replace(/^https:\/\//, "")}`,
  };
}

/** Throws if the application of the account takes no part in sharing. */
export function federationOf(account: Account): Federation {
  const { federationAddress, federatedId } = account;
  if (federationAddress === undefined || federatedId === undefined)
    throw new Error(
      `${where(account)} cannot share, because its application takes no part in it`,
    );
  return { federationAddress, federatedId };
}

const federated = "6";

/** What the recipient may do with a file, by Nextcloud's own names and numbers. It has two more for folders. */
export const permissionValues = { read: 1, update: 2, share: 16 } as const;

export type Permission = keyof typeof permissionValues;

/** Returns the id of the share. */
export async function createShare(
  sharer: Access,
  path: string,
  recipient: string,
  permissions: readonly Permission[],
): Promise<string> {
  const share = await answerTo(sharer, "shares", {
    method: "POST",
    body: new URLSearchParams({
      path: `/${path}`,
      shareType: federated,
      shareWith: recipient,
      permissions: String(
        permissions.reduce((sum, name) => sum | permissionValues[name], 0),
      ),
    }),
  });
  return idOf("share", mappingOf("The share", share).id);
}

/** Also withdraws it from the recipient, whose application is told. */
export async function deleteShare(sharer: Access, id: string): Promise<void> {
  await answerTo(sharer, `shares/${id}`, { method: "DELETE" });
}

export async function receivedShares(
  recipient: Access,
  state: "pending" | "accepted",
): Promise<readonly ReceivedShare[]> {
  const shares = await answerTo(
    recipient,
    state === "pending" ? "remote_shares/pending" : "remote_shares",
  );
  if (!Array.isArray(shares))
    throw new Error(`The ${state} shares of ${recipient.user} are not a list`);
  return shares.map((value) => {
    const share = mappingOf("A received share", value);
    return {
      id: idOf("received share", share.id),
      remote: textOf("remote", share.remote).replace(/\/+$/, ""),
      remoteId: idOf("share at its origin", share.remote_id),
    };
  });
}
