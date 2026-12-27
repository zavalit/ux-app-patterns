// Who listens while runs are performed. Each only hears the log, and each can be left out.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  assertNever,
  canonicalFailureOf,
  resultOf,
} from "@ux-app-patterns/execution-model";
import {
  headerOf,
  runsOf,
  type Listener,
  type RunEntry,
  type RunRecord,
} from "./log.ts";
import { verdictOf, type Verdict } from "./verdict.ts";

/** Writes each entry as a line of JSON at once, so what was told is saved even if the runs are stopped. */
export function writingTo(file: string): Listener {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "");
  return (entry) => appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

/** The values of one printed line. Text is ready to be read, and an object is left to who prints it. */
type Line = readonly unknown[];

function judged(verdict: Verdict, mark: string): readonly Line[] {
  switch (verdict.kind) {
    case "clean":
      return [[`${mark}${verdict.reason}`]];
    case "findings":
      return verdict.findings.map((finding) => [`✗ ${finding}`]);
    case "stopped":
      return [[`✗ ${verdict.reason}`]];
    default:
      return assertNever(verdict, "Unexpected verdict");
  }
}

function endingOf(record: RunRecord): readonly Line[] {
  const verdict = verdictOf(record);
  switch (record.started.mode) {
    case "live":
      return judged(verdict, "✓ ");
    case "materialise":
      return judged(verdict, "");
    case "replay": {
      const { unverified, assumed, canonicalFailures } = resultOf(
        record.events,
      );
      return [
        ...(verdict.kind === "stopped"
          ? []
          : [["Replay completed", { unverified, assumed, canonicalFailures }]]),
        ...judged(verdict, "✓ "),
      ];
    }
    default:
      return assertNever(record.started.mode, "Unexpected mode");
  }
}

/** What a person reads of `entry`, given what was told `before` it of the same run. */
function linesOf(
  entry: RunEntry,
  before: readonly RunEntry[],
): readonly Line[] {
  switch (entry.kind) {
    case "run-started":
      return before.length ? [] : [[`\n── ${headerOf(entry)}`]];
    case "step-taken": {
      if (entry.trace === undefined) return [];
      const failure = canonicalFailureOf(entry);
      return [
        [entry.trace],
        ...(failure
          ? [
              [
                `   canonical failed (${failure.message}): continued with the fallback`,
              ],
            ]
          : []),
      ];
    }
    case "checked": {
      const { checkId, kind, status, message } = entry.result;
      return [
        [
          `   check ${checkId} (${kind}): ${status}${message ? ` — ${message}` : ""}`,
        ],
      ];
    }
    case "step-started":
    case "step-failed": // The run that it stops says why.
      return [];
    case "run-completed":
    case "run-failed":
      return runsOf([...before, entry])
        .slice(-1)
        .flatMap(endingOf);
    default:
      return assertNever(entry, "Unexpected entry");
  }
}

/** Prints what a person follows, one line after the other. */
export function printing(print: (...line: Line) => void): Listener {
  let told: readonly RunEntry[] = [];
  return (entry) => {
    if (entry.kind === "log-started" || entry.kind === "log-finished") return;
    const before = told[0]?.run === entry.run ? told : [];
    for (const line of linesOf(entry, before)) print(...line);
    told = [...before, entry];
  };
}
