// The login of an account: the component `account` provides it, and whatever acts as the account takes it.
import { send } from "./http.ts";
import { baseAddress } from "./applications.ts";
import { mappingOf, textOf } from "./settings.ts";

export type Login = Readonly<{ user: string; password: string }>;

/** One account of one application. */
export type Access = Login & Readonly<{ url: string }>;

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
