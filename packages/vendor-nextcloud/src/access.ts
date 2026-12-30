// An account: `account` provides it, and whatever acts as it or observes as it takes it.
import { send } from "./http.ts";
import { baseAddress } from "./applications.ts";
import { mappingOf, textOf } from "./settings.ts";

export type Login = Readonly<{ user: string; password: string }>;

/** One account of one application. */
export type Access = Login & Readonly<{ url: string }>;

/** How others share with an account. */
export type Federation = Readonly<{
  /** What others enter to share with the account, as its own settings page states it. */
  federatedId: string;
}>;

/** What is provided of an account. How others share with it is absent if its application takes no part in sharing. */
export type Account = Access & Partial<Federation>;

/** `what` leads to the two settings, such as `administrator.`. */
export const loginOf = (
  what: string,
  { user, password }: Readonly<Record<string, unknown>>,
): Login => ({
  user: textOf(`${what}user`, user),
  password: textOf(`${what}password`, password),
});

export function accessOf(what: string, value: unknown): Access {
  const { url, user, password } = mappingOf(what, value);
  return {
    url: baseAddress(`${what}.url`, url),
    user: textOf(`${what}.user`, user),
    password: textOf(`${what}.password`, password),
  };
}

export const where = ({ user, url }: Access) => `${user} at ${url}`;

export const requestAs = (
  { url, user, password }: Access,
  path: string,
  { headers, ...init }: RequestInit = {},
): Promise<Response> =>
  send(new URL(path, url), {
    ...init,
    headers: {
      Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
      "OCS-APIRequest": "true",
      ...headers,
    },
  });

/** Observes as an account, and can do nothing else: it neither states the password nor sends anything but GET. */
export type Reader = Readonly<{
  url: string;
  user: string;
  /** What messages call it. */
  name: string;
  read(path: string): Promise<Response>;
}>;

export const readerOf = (access: Access): Reader => ({
  url: access.url,
  user: access.user,
  name: where(access),
  read: (path) => requestAs(access, path, { method: "GET" }),
});
