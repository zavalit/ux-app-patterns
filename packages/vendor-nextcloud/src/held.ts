import type { PreparationOutcome } from "@ux-app-patterns/execution-model";
import { asError, attempt, withReleaseErrors } from "./errors.ts";

/** Something in an application that is made here, and therefore removed here. */
type Held<T> = Readonly<{
  /** Nothing is removed if this fails, because what is there may belong to somebody else. */
  make: () => Promise<T>;
  /** What else has to succeed before it can be used. */
  complete?: (made: T) => Promise<void>;
  remove: (made: T) => Promise<readonly Error[]>;
}>;

/** Holds it for the duration of `use`. */
export async function hold<T, R>(
  { make, complete, remove }: Held<T>,
  use: (made: T) => Promise<R>,
): Promise<PreparationOutcome<R>> {
  const made = await attempt(make);
  if (made.kind === "failed")
    return { kind: "not-provided", error: made.error };
  const completed = await attempt(async () => complete?.(made.value));
  if (completed.kind === "failed")
    return {
      kind: "not-provided",
      error: withReleaseErrors(completed.error, await remove(made.value)),
    };
  let result;
  let releaseErrors: readonly Error[];
  try {
    result = await use(made.value);
  } finally {
    // By contract `use` never fails, but what was made is removed even if it does.
    releaseErrors = await remove(made.value);
  }
  return { kind: "provided", result, releaseErrors };
}

/**
 * Makes a change. One that does not succeed may have been made nevertheless: Nextcloud also answers 400 or 403 when it
 * failed halfway, or when another application did.
 */
export const change = <T>(
  action: string,
  leftover: string,
  work: () => Promise<T>,
): Promise<T> =>
  work().catch((cause: unknown) => {
    throw new Error(
      `It is uncertain whether ${action} succeeded, and ${leftover} may be left: ${asError(cause).message}`,
    );
  });

/** The errors of a removal. */
export async function errorsOf(
  work: () => Promise<void>,
): Promise<readonly Error[]> {
  const done = await attempt(work);
  return done.kind === "failed" ? [done.error] : [];
}
