import type { PreparationOutcome } from "@ux-app-patterns/execution-model";
import { withReleaseErrors } from "./errors.ts";

/** One outcome for something held within something else. The inner one is released first. */
export function flatten<R>(
  outer: PreparationOutcome<PreparationOutcome<R>>,
): PreparationOutcome<R> {
  if (outer.kind === "not-provided") return outer;
  const { result: inner, releaseErrors } = outer;
  return inner.kind === "not-provided"
    ? {
        kind: "not-provided",
        error: withReleaseErrors(inner.error, releaseErrors),
      }
    : { ...inner, releaseErrors: [...inner.releaseErrors, ...releaseErrors] };
}

/**
 * The same outcome with errors that do not state any of `secrets`. Error messages are published, and part of
 * them comes from Docker or from an application, which may repeat what it was given. The causes are left out,
 * because they may state it too.
 */
export function withoutSecrets<R>(
  secrets: readonly string[],
  outcome: PreparationOutcome<R>,
): PreparationOutcome<R> {
  // Also as it appears within quotes. The longest first, because one may contain another.
  const stated = secrets
    .flatMap((secret) => [secret, JSON.stringify(secret).slice(1, -1)])
    .sort((one, other) => other.length - one.length);
  const safe = ({ message }: Error) =>
    new Error(
      stated.reduce((text, secret) => text.replaceAll(secret, "***"), message),
    );
  return outcome.kind === "not-provided"
    ? { kind: "not-provided", error: safe(outcome.error) }
    : { ...outcome, releaseErrors: outcome.releaseErrors.map(safe) };
}
