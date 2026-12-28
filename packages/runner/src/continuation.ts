// Continuation safety gate: owned strictly by runner.
// Authorizes fallback recovery only when AttemptOutcome is `unchanged` and `before` expectations still hold.
import {
  assertNever,
  type AttemptOutcome,
  type ContinuationAuthorization,
  type ContinuationGate,
} from "@ux-app-patterns/execution-model";

export type { ContinuationAuthorization, ContinuationGate };

export const authorizeContinuation: ContinuationGate = async (
  outcome: AttemptOutcome,
  confirmBefore: () => Promise<boolean>,
): Promise<ContinuationAuthorization> => {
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
};
