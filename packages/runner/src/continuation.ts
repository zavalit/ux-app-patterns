// Continuation safety gate: owned strictly by runner.
// Authorizes fallback recovery only when AttemptOutcome is `unchanged` and `before` expectations still hold.
import {
  assertNever,
  AttemptError,
  type AttemptOutcome,
  type ContinuationAuthorization,
  type ContinuationGate,
} from "@ux-app-patterns/execution-model";

export type { ContinuationAuthorization, ContinuationGate };

/** Extracts the observed AttemptOutcome from an error, failing closed to `uncertain`. */
export function attemptOutcomeOf(error: unknown): AttemptOutcome {
  if (error instanceof AttemptError) return error.outcome;
  return {
    kind: "uncertain",
    reason: "the attempt did not report an unchanged outcome",
  };
}

export async function authorizeContinuation(
  outcome: AttemptOutcome,
  confirmBefore: () => Promise<boolean>,
): Promise<ContinuationAuthorization> {
  switch (outcome.kind) {
    case "uncertain":
      return {
        kind: "refused",
        reason: `application may have changed: ${outcome.reason}`,
      };
    case "unchanged":
      return (await confirmBefore())
        ? { kind: "authorized" }
        : { kind: "refused", reason: "before expectations no longer hold" };
    default:
      return assertNever(outcome, "Unexpected attempt outcome");
  }
}

export const continuationGate: ContinuationGate = (error, confirmBefore) =>
  authorizeContinuation(attemptOutcomeOf(error), confirmBefore);
