// The report of --report, made from the log: the path of every run as it was taken, and how it ended. Nothing is judged.
import {
  canonicalFailureOf,
  resultOf,
  type CanonicalFailure,
  type CheckResult,
  type Id,
  type MaterialisationResult,
  type PerformedAction,
  type RunEvent,
} from "@ux-app-patterns/execution-model";
import type { Run } from "@ux-app-patterns/host";
import type { RunRecord } from "./log.ts";

/** One relationship that was taken: what was done, and what was found there. */
type ReportedStep = Readonly<{
  relationship: Id;
  performed: readonly PerformedAction[];
  canonicalFailure?: CanonicalFailure;
  checks?: readonly CheckResult[];
}>;

export type ReportedRun = Pick<
  Run,
  "test" | "journey" | "caseId" | "executor" | "inputMode"
> &
  Readonly<{
    steps: readonly ReportedStep[];
    replayed?: Readonly<{ steps: readonly ReportedStep[] }> &
      Partial<Pick<MaterialisationResult, "unverified" | "assumed">>;
    error?: string;
  }>;

const stepsOf = (events: readonly RunEvent[]): readonly ReportedStep[] =>
  events.flatMap((event) => {
    if (event.kind !== "step-taken") return [];
    const canonicalFailure = canonicalFailureOf(event);
    const checks = events.flatMap((other) =>
      other.kind === "checked" && other.check.atStep === event.step.index
        ? [other.result]
        : [],
    );
    return [
      {
        relationship: event.step.relationship,
        performed: event.attempts.flatMap(({ performed }) => performed),
        ...(canonicalFailure && { canonicalFailure }),
        ...(checks.length && { checks }),
      },
    ];
  });

export function reportOf(
  records: readonly RunRecord[],
): readonly ReportedRun[] {
  const reported = new Map<number, ReportedRun>();
  for (const { started, events, ended } of records) {
    const { run, mode, test, journey, executor, inputMode, caseId } = started;
    const steps = stepsOf(events);
    const { unverified, assumed } = resultOf(events);
    reported.set(run, {
      ...(reported.get(run) ?? {
        test,
        journey,
        executor,
        inputMode,
        ...(caseId !== undefined && { caseId }),
        steps: [],
      }),
      ...(mode === "replay"
        ? {
            replayed: {
              steps,
              ...(ended?.kind === "run-completed" && { unverified, assumed }),
            },
          }
        : { steps }),
      ...(ended?.kind === "run-failed" && { error: ended.reason }),
    });
  }
  return [...reported.values()];
}
