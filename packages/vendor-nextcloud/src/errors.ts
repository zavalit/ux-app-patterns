export const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

/** With its cause, because `fetch` states there why it failed. */
export function reasonOf(cause: unknown): string {
  const { message, cause: deeper } = asError(cause);
  return deeper === undefined ? message : `${message}: ${reasonOf(deeper)}`;
}

/** The error of a preparation that also failed to remove what it had already created. Both are stated. */
export const withReleaseErrors = (
  error: Error,
  releaseErrors: readonly Error[],
): Error =>
  releaseErrors.length
    ? new AggregateError(
        [error, ...releaseErrors],
        `${error.message}\nAfterwards, releasing failed too: ${releaseErrors.map(({ message }) => message).join("; ")}`,
        { cause: error },
      )
    : error;

export type Attempt<T> =
  | Readonly<{ kind: "succeeded"; value: T }>
  | Readonly<{ kind: "failed"; error: Error }>;

export async function attempt<T>(work: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { kind: "succeeded", value: await work() };
  } catch (cause) {
    return { kind: "failed", error: asError(cause) };
  }
}
