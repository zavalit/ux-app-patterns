// Judges a run by what was told of it. Neither the run nor the log does that.
import { assertNever, resultOf } from "@ux-app-patterns/execution-model";
import { findingsOf } from "@ux-app-patterns/host";
import { headerOf, type RunRecord } from "./log.ts";

export type Verdict =
  | Readonly<{ kind: "clean"; reason: string }>
  | Readonly<{ kind: "findings"; findings: readonly string[] }>
  | Readonly<{ kind: "stopped"; reason: string }>;

export function verdictOf({ started, events, ended }: RunRecord): Verdict {
  if (ended?.kind !== "run-completed")
    return { kind: "stopped", reason: ended?.reason ?? "The log ends here" };
  // Materialising only declares the checks; the replay verifies them.
  const findings =
    started.mode === "materialise"
      ? []
      : findingsOf(started, resultOf(events).checks);
  return findings.length
    ? { kind: "findings", findings }
    : { kind: "clean", reason: ended.reason };
}

/** One line for a run that was stopped or has findings. */
export function problemsOf(record: RunRecord): readonly string[] {
  const header = headerOf(record.started);
  const verdict = verdictOf(record);
  switch (verdict.kind) {
    case "clean":
      return [];
    case "findings":
      return [header];
    case "stopped":
      return [`${header}: ${verdict.reason}`];
    default:
      return assertNever(verdict, "Unexpected verdict");
  }
}
