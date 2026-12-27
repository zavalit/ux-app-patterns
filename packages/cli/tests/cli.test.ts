import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { CheckResult, RunEvent } from "@ux-app-patterns/execution-model";
import type { Run } from "@ux-app-patterns/host";
import {
  artifactFileName,
  filterRuns,
  parseCliArgs,
  performRuns,
  printing,
  runCli,
  type ReportedRun,
} from "../src/index.ts";

test("parseCliArgs parses suite path, modes, filters, and options", () => {
  const parsed = parseCliArgs([
    "suites/mesh.yaml",
    "--materialise",
    "--replay",
    "--headed",
    "--pause",
    "250",
    "--out",
    "tmp/mats",
    "--base-url",
    "http://localhost:4321/",
    "--serve",
    "suites/dist",
    "--report",
    "tmp/report.json",
    "--log",
    "tmp/log.jsonl",
    "--test",
    "moved-file",
    "--test",
    "searched-file",
    "--journey",
    "move",
    "--executor",
    "web-keyboard",
    "--input-mode",
    "keyboard",
    "--case",
    "cancel-create",
    "--plugins",
    "./custom-plugins.ts",
  ]);

  assert.deepEqual(parsed, {
    suite: "suites/mesh.yaml",
    help: false,
    list: false,
    materialise: true,
    replay: true,
    headed: true,
    pauseMs: 250,
    outDir: "tmp/mats",
    baseUrl: "http://localhost:4321/",
    serveDir: "suites/dist",
    report: "tmp/report.json",
    log: "tmp/log.jsonl",
    tests: ["moved-file", "searched-file"],
    journeys: ["move"],
    executors: ["web-keyboard"],
    inputModes: ["keyboard"],
    cases: ["cancel-create"],
    plugins: ["./custom-plugins.ts"],
  });
});

test("parseCliArgs rejects missing suite, unknown flags, and invalid pause", () => {
  assert.throws(() => parseCliArgs([]), /Missing path to a suite file/);
  assert.throws(
    () => parseCliArgs(["a.yaml", "b.yaml"]),
    /Expected one suite file/,
  );
  assert.throws(
    () => parseCliArgs(["a.yaml", "--verify"]),
    /Unknown option '--verify'/,
  );
  assert.throws(
    () => parseCliArgs(["a.yaml", "--pause=-1"]),
    /Invalid --pause value/,
  );
  assert.equal(parseCliArgs(["--help"]).help, true);
});

test("artifactFileName formats deterministic filenames with optional caseId", () => {
  assert.equal(
    artifactFileName({
      test: "moved-file",
      journey: "move",
      inputMode: "keyboard",
    }),
    "moved-file--move--keyboard.json",
  );
  assert.equal(
    artifactFileName({
      test: "focus-returns",
      journey: "drive",
      inputMode: "keyboard",
      caseId: "urn:ex:invoke-create -> urn:ex:cancel-create",
    }),
    "focus-returns--drive--keyboard--urn_ex_invoke-create_-_urn_ex_cancel-create.json",
  );
});

test("filterRuns filters by test, journey, executor, inputMode, and caseId", () => {
  const stub = (
    fields: Pick<Run, "test" | "journey" | "executor" | "inputMode" | "caseId">,
  ): Run => ({
    ...fields,
    checks: [],
    execute: () => Promise.resolve("ok"),
    materialise: () => Promise.reject(new Error("unused")),
    verify: () => Promise.reject(new Error("unused")),
  });

  const runs = [
    stub({
      test: "searched-file",
      journey: "search",
      executor: "web-default",
      inputMode: "default",
    }),
    stub({
      test: "searched-file-keyboard",
      journey: "search",
      executor: "web-keyboard",
      inputMode: "keyboard",
      caseId: "case:alpha",
    }),
  ];

  assert.equal(
    filterRuns(runs, {
      tests: [],
      journeys: ["search"],
      executors: [],
      inputModes: ["keyboard"],
      cases: ["alpha"],
    }).length,
    1,
  );
});

const taken = (
  index: number,
  relationship: string,
  more: Partial<Extract<RunEvent, { kind: "step-taken" }>> = {},
): RunEvent => ({
  kind: "step-taken",
  step: { index, relationship },
  destination: "d",
  attempts: [],
  ...more,
});

test("performRuns rejects after all runs when a run crashes, a check has a finding, or a declared check never ran, and reports what was executed", async () => {
  const performed: string[] = [];
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const report = join(directory, "report.json");
  const run = (
    name: string,
    status?: CheckResult["status"],
    declared = true,
  ): Run => {
    const checks: CheckResult[] = status
      ? [{ checkId: "check", kind: "kind", status }]
      : [];
    return {
      test: name,
      journey: "j",
      executor: "e",
      inputMode: "keyboard",
      checks: declared ? [{ id: "check", kind: "kind" }] : [],
      async execute(emit) {
        performed.push(name);
        emit(taken(0, "r"));
        for (const result of checks) {
          const { checkId: id, kind } = result;
          emit({
            kind: "checked",
            check: { id, binding: id, kind, atStep: 0 },
            result,
          });
        }
        return name;
      },
      materialise: () => Promise.reject(new Error("unused")),
      verify: () => Promise.reject(new Error("unused")),
    };
  };
  const options = {
    materialise: false,
    replay: false,
    outDir: "",
    pauseMs: 0,
  };
  try {
    await performRuns(
      [run("undeclared", undefined, false), run("regular", "passed")],
      options,
      [],
    );
    performed.length = 0;
    await assert.rejects(
      performRuns(
        [
          {
            ...run("crash"),
            execute: () => Promise.reject(new Error("no way through")),
          },
          run("finding", "failed"),
          run("never-checked"),
          run("regular", "passed"),
        ],
        { ...options, report },
        [],
      ),
      (error: Error) =>
        /3 of 4 runs/.test(error.message) &&
        /crash[^]*no way through[^]*finding[^]*never-checked/.test(
          error.message,
        ) &&
        !/regular/.test(error.message),
    );
    assert.equal(performed.length, 3);
    const reported = JSON.parse(
      readFileSync(report, "utf8"),
    ) as readonly ReportedRun[];
    assert.deepEqual(
      reported.map(({ test, steps, error }) => [
        test,
        steps.flatMap(({ checks = [] }) => checks.map(({ status }) => status)),
        error,
      ]),
      [
        ["crash", [], "no way through"],
        ["finding", ["failed"], undefined],
        ["never-checked", [], undefined],
        ["regular", ["passed"], undefined],
      ],
    );
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("a live run says when the canonical route failed and the fallback stepped in", async () => {
  const lines: unknown[] = [];
  await performRuns(
    [
      {
        test: "t",
        journey: "j",
        executor: "e",
        inputMode: "keyboard",
        checks: [],
        async execute(emit) {
          emit(taken(0, "walked", { trace: "walked" }));
          emit(
            taken(1, "recovered", {
              trace: "recovered",
              attempts: [
                { route: "canonical", performed: [], failed: "no focus" },
                { route: "fallback", performed: [] },
              ],
            }),
          );
          return "done";
        },
        materialise: () => Promise.reject(new Error("unused")),
        verify: () => Promise.reject(new Error("unused")),
      },
    ],
    { materialise: false, replay: false, outDir: "", pauseMs: 0 },
    [printing((line) => lines.push(line))],
  );
  assert.deepEqual(lines, [
    "\n── t / j (e · keyboard)",
    "walked",
    "recovered",
    "   canonical failed (no focus): continued with the fallback",
    "✓ done",
  ]);
});

test("the report of a replay holds its path, also when it fails", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const report = join(directory, "report.json");
  const run = (test: string, fails: boolean): Run => ({
    test,
    journey: "j",
    executor: "e",
    inputMode: "keyboard",
    checks: [],
    execute: () => Promise.reject(new Error("unused")),
    materialise: () => Promise.reject(new Error("unused")),
    verify(_, emit) {
      emit(
        taken(0, "taken", {
          attempts: [{ route: "canonical", performed: [{ kind: "press" }] }],
        }),
      );
      return fails
        ? Promise.reject(new Error("stuck"))
        : Promise.resolve({
            unverified: [],
            assumed: [],
            checks: [],
            canonicalFailures: [],
          });
    },
  });
  const runs = [run("passes", false), run("fails", true)];
  try {
    for (const item of runs)
      writeFileSync(join(directory, artifactFileName(item)), "{}");
    await assert.rejects(
      performRuns(
        runs,
        {
          materialise: false,
          replay: true,
          outDir: directory,
          pauseMs: 0,
          report,
        },
        [],
      ),
      /1 of 2 runs/,
    );
    const steps = [{ relationship: "taken", performed: [{ kind: "press" }] }];
    const [passes, fails] = JSON.parse(
      readFileSync(report, "utf8"),
    ) as readonly ReportedRun[];
    assert.deepEqual(passes?.replayed, { steps, unverified: [], assumed: [] });
    assert.deepEqual(fails?.replayed, { steps });
    assert.equal(fails?.error, "stuck");
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("runCli --replay fails with a clear message when artifacts do not exist", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const originalLog = console.log;
  console.log = () => {};
  try {
    writeFileSync(
      join(directory, "mesh.yaml"),
      `
kind: suite
model: { use: test/model }
tests:
  t:
    journeys:
      - id: j
        source: model.yamlld
        select: urn:journey
        executor: web
        resolver: { use: test/resolver }
executors:
  web:
    use: test/executor
    inputMode: default
    client: { use: test/client }
`,
    );
    await assert.rejects(
      runCli(
        [
          "mesh.yaml",
          "--plugins",
          fileURLToPath(new URL("stub-registry.ts", import.meta.url)),
          "--replay",
          "--out",
          "artifacts",
        ],
        directory,
      ),
      /Materialisation artifact not found:.*t--j--default\.json.*Run with --materialise first/,
    );
  } finally {
    console.log = originalLog;
    rmSync(directory, { recursive: true });
  }
});
