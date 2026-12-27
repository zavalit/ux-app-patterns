// The log of what is performed: the events of each run, and where it begins and ends. It is data and judges nothing.
// Console, report, log file and verdict are all made from it.
import { assertNever, type RunEvent } from "@ux-app-patterns/execution-model";
import type { Run } from "@ux-app-patterns/host";

/** `materialise` also saves the path that it takes, and `replay` takes a saved one. */
export type Mode = "live" | "materialise" | "replay";

/** What is known of a run before it starts. */
export type Planned = Pick<
  Run,
  "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks" | "path"
>;
type RunStarted = Readonly<{ kind: "run-started"; mode: Mode }> & Planned;
type RunEnded = Readonly<{
  kind: "run-completed" | "run-failed";
  reason: string;
}>;
export type LogEvent = RunStarted | RunEvent | RunEnded;

/** `run` counts from 0. A run that is materialised and then replayed starts twice with the same number. */
export type RunEntry = Readonly<{ at: string; run: number }> & LogEvent;

/** Without a `log-finished` at its end, a log was cut short. */
export type Entry =
  | Readonly<{ at: string; kind: "log-started"; version: 1 }>
  | RunEntry
  | Readonly<{ at: string; kind: "log-finished" }>;

/** Hears every entry, in order. Nobody waits for it, so one that has to wait for something keeps a queue of its own. */
export type Listener = (entry: Entry) => void;

/**
 * Tells each of `listeners` the same. One that throws is `lost`: it is told nothing more, because it has missed something.
 * The others hear the rest, and whoever tells goes on.
 */
export function toAll(
  listeners: readonly Listener[],
  lost: (error: unknown) => void,
): Listener {
  const listening = new Set(listeners);
  return (entry) => {
    for (const listener of listening)
      try {
        listener(entry);
      } catch (error) {
        listening.delete(listener);
        lost(error);
      }
  };
}

export const startOf = (
  mode: Mode,
  { test, journey, caseId, executor, inputMode, checks, path }: Planned,
): RunStarted => ({
  kind: "run-started",
  mode,
  test,
  journey,
  ...(caseId !== undefined && { caseId }),
  executor,
  inputMode,
  checks,
  ...(path && { path }),
});

export const headerOf = ({
  test,
  journey,
  caseId,
  executor,
  inputMode,
}: Planned): string =>
  `${test} / ${journey} (${executor} · ${inputMode})${caseId ? ` [${caseId}]` : ""}`;

/** One run in one mode, as far as it was told. Without an end it was cut short. */
export type RunRecord = Readonly<{
  started: Extract<RunEntry, RunStarted>;
  events: readonly Extract<RunEntry, RunEvent>[];
  ended?: Extract<RunEntry, RunEnded>;
}>;

/** The runs of a log, in the order in which they started. */
export function runsOf(entries: readonly Entry[]): readonly RunRecord[] {
  type Heard = {
    started: RunRecord["started"];
    events: RunRecord["events"][number][];
    ended?: NonNullable<RunRecord["ended"]>;
  };
  const records: Heard[] = [];
  const latest = new Map<number, Heard>();
  const recordOf = (run: number) => {
    const record = latest.get(run);
    if (!record) throw new Error(`Run ${run} has not started`);
    return record;
  };
  for (const entry of entries)
    switch (entry.kind) {
      case "log-started":
      case "log-finished":
        break;
      case "run-started": {
        const record: Heard = { started: entry, events: [] };
        latest.set(entry.run, record);
        records.push(record);
        break;
      }
      case "step-started":
      case "step-taken":
      case "step-failed":
      case "checked":
        recordOf(entry.run).events.push(entry);
        break;
      case "run-completed":
      case "run-failed":
        recordOf(entry.run).ended = entry;
        break;
      default:
        assertNever(entry, "Unexpected entry");
    }
  return records;
}
