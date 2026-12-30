// Requests to an application. Errors are printed and published, so they state the operation and what kind of
// failure it was, never what was sent or answered: an application may repeat credentials, and so does the error
// of a parser that quotes it.

/** What Node or the system calls a failure, such as ECONNREFUSED or TimeoutError. */
export function codeOf(cause: unknown): string {
  const {
    name,
    code,
    cause: deeper,
  } = Object(cause) as Partial<{
    name: string;
    code: unknown;
    cause: unknown;
  }>;
  if (typeof code === "string") return code;
  return deeper === undefined ? (name ?? "unknown reason") : codeOf(deeper);
}

/** A redirect is returned as it is, because it means that the application is known by another address. */
export const send = (url: URL, init: RequestInit = {}): Promise<Response> =>
  fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
    ...init,
  }).catch((cause: unknown) => {
    throw new Error(
      `${init.method ?? "GET"} ${url.href} failed: ${codeOf(cause)}`,
    );
  });

export const jsonOf = (response: Response): Promise<unknown> =>
  response.json().catch((cause: unknown) => {
    throw new Error(
      `${response.url} gave no JSON that can be read: ${codeOf(cause)}`,
    );
  });

const brokenOff =
  ({ url, status }: Response) =>
  (cause: unknown): never => {
    throw new Error(
      `${url} answered ${status} and broke off: ${codeOf(cause)}`,
    );
  };

/** Receives all of the answer without keeping it, because it can be of any size. */
export const readToEnd = async (response: Response): Promise<void> =>
  response.body?.pipeTo(new WritableStream()).catch(brokenOff(response));

/** The status and, where Nextcloud adds a code of its own, that too. Its message is left out. */
export async function statusOf(response: Response): Promise<string> {
  const body = await response.text().catch(brokenOff(response));
  const [, code] = /"statuscode":(\d{3,4})\b/.exec(body) ?? [];
  return code === undefined || code === `${response.status}`
    ? `${response.status}`
    : `${response.status} (OCS ${code})`;
}
