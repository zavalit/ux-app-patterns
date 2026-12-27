// What is told while runs are performed, who hears it, and what is made from it.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type {
  Materialisation,
  RunEvent,
} from "@ux-app-patterns/execution-model";
import type { Run } from "@ux-app-patterns/host";
import {
  performRuns,
  printing,
  runsOf,
  verdictOf,
  writingTo,
  type Entry,
  type Listener,
} from "../src/index.ts";

const started: RunEvent = {
  kind: "step-started",
  step: { index: 0, relationship: "open" },
};
const taken: RunEvent = {
  kind: "step-taken",
  step: { index: 0, relationship: "open" },
  destination: "dialog",
  attempts: [{ route: "canonical", performed: [{ kind: "press" }] }],
};
const checked: RunEvent = {
  kind: "checked",
  check: { id: "returned", binding: "returned", kind: "k", atStep: 0 },
  result: { checkId: "returned", kind: "k", status: "passed" },
};
const materialisation: Materialisation = {
  version: 4,
  entry: "entry",
  inputMode: "keyboard",
  opening: [],
  relationships: [],
};

const runOf = (test: string, overrides: Partial<Run> = {}): Run => ({
  test,
  journey: "j",
  executor: "e",
  inputMode: "keyboard",
  checks: [{ id: "returned", kind: "k" }],
  path: ["open"],
  async execute(emit) {
    for (const event of [started, taken, checked]) emit(event);
    return "done";
  },
  async materialise(emit) {
    for (const event of [started, taken]) emit(event);
    return materialisation;
  },
  async verify(_, emit) {
    for (const event of [started, taken, checked]) emit(event);
    return { unverified: [], assumed: [], checks: [], canonicalFailures: [] };
  },
  ...overrides,
});

const live = { materialise: false, replay: false, outDir: "", pauseMs: 0 };
const noon = () => new Date("2026-01-01T12:00:00Z");

/** Everything that is told while `runs` are performed, with what they save in a directory that is gone afterwards. */
async function toldOf(
  runs: readonly Run[],
  options: Partial<typeof live> = {},
  ...others: readonly Listener[]
) {
  const outDir = mkdtempSync(join(tmpdir(), "cli-log-"));
  const entries: Entry[] = [];
  try {
    const failure = await performRuns(
      runs,
      { ...live, outDir, ...options },
      [...others, (entry) => entries.push(entry)],
      noon,
    ).then(
      () => undefined,
      (error: Error) => error.message,
    );
    return { entries, failure, outDir };
  } finally {
    rmSync(outDir, { recursive: true });
  }
}

test("a log tells each run from what is planned to how it ends", async () => {
  const { entries, failure } = await toldOf([
    runOf("clean"),
    runOf("blocked", {
      caseId: "case",
      execute: () => Promise.reject(new Error("no way through")),
    }),
  ]);
  const at = "2026-01-01T12:00:00.000Z";
  const planned = {
    kind: "run-started",
    mode: "live",
    journey: "j",
    executor: "e",
    inputMode: "keyboard",
    checks: [{ id: "returned", kind: "k" }],
    path: ["open"],
  };
  assert.deepEqual(entries, [
    { at, kind: "log-started", version: 1 },
    { at, run: 0, ...planned, test: "clean" },
    { at, run: 0, ...started },
    { at, run: 0, ...taken },
    { at, run: 0, ...checked },
    { at, run: 0, kind: "run-completed", reason: "done" },
    { at, run: 1, ...planned, test: "blocked", caseId: "case" },
    { at, run: 1, kind: "run-failed", reason: "no way through" },
    { at, kind: "log-finished" },
  ]);
  assert.match(failure ?? "", /1 of 2 runs failed:\n {2}blocked .*no way/);
});

test("a run that is materialised and replayed starts twice under its number, and ends where one of them fails", async () => {
  const modesOf = async (run: Run) => {
    const { entries } = await toldOf([run], {
      materialise: true,
      replay: true,
    });
    return runsOf(entries).map((record) => [
      record.started.run,
      record.started.mode,
      record.events.map(({ kind }) => kind),
      verdictOf(record).kind,
    ]);
  };
  const steps = ["step-started", "step-taken"];
  assert.deepEqual(await modesOf(runOf("clean")), [
    // It only declares its checks, so none is missing.
    [0, "materialise", steps, "clean"],
    [0, "replay", [...steps, "checked"], "clean"],
  ]);
  assert.deepEqual(
    await modesOf(
      runOf("stuck", {
        async materialise(emit) {
          emit(started);
          throw new Error("stuck");
        },
      }),
    ),
    [[0, "materialise", ["step-started"], "stopped"]],
  );
});

test("a listener that fails hears no more, changes nothing for the others, and is not passed over", async () => {
  const runs = [runOf("first"), runOf("second")];
  const alone = await toldOf(runs);
  let heard = 0;
  const together = await toldOf(runs, {}, () => {
    heard++;
    throw new Error("disk full");
  });
  assert.equal(heard, 1);
  assert.deepEqual(together.entries, alone.entries);
  assert.equal(alone.failure, undefined);
  assert.match(together.failure ?? "", /A listener failed.*disk full/);
});

test("a log file holds every entry as soon as it is told, so a log that is cut short can still be read", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-log-"));
  try {
    const file = join(directory, "nested", "log.jsonl");
    const read = () =>
      readFileSync(file, "utf8")
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line) as Entry);
    let halfway: readonly Entry[] = [];
    const { entries } = await toldOf(
      [
        runOf("watched", {
          async execute(emit) {
            emit(started);
            halfway = read();
            emit(taken);
            emit(checked);
            return "done";
          },
        }),
      ],
      {},
      writingTo(file),
    );
    assert.deepEqual(read(), entries);
    assert.deepEqual(halfway, entries.slice(0, 3));

    const [record] = runsOf(halfway);
    assert.equal(record?.ended, undefined);
    assert.throws(() => runsOf(entries.slice(2)), /Run 0 has not started/);
    assert.deepEqual(record && verdictOf(record), {
      kind: "stopped",
      reason: "The log ends here",
    });
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("what is printed of a replay comes with its result, and a second pass gets no header of its own", async () => {
  const lines: (readonly unknown[])[] = [];
  const { outDir } = await toldOf(
    [runOf("clean")],
    { materialise: true, replay: true },
    printing((...line) => lines.push(line)),
  );
  assert.deepEqual(lines, [
    ["\n── clean / j (e · keyboard)"],
    [`Materialised ${join(outDir, "clean--j--keyboard.json")}`],
    ["   check returned (k): passed"],
    [
      "Replay completed",
      { unverified: [], assumed: [], canonicalFailures: [] },
    ],
    ["✓ Replayed"],
  ]);
});
