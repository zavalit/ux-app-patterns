import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type {
  CheckResult,
  ExecutionStep,
} from "@ux-app-patterns/execution-model";
import type { Run } from "@ux-app-patterns/host";
import {
  artifactFileName,
  filterRuns,
  parseCliArgs,
  performRuns,
  runCli,
  type ReportedRun,
} from "../src/index.ts";

test("parseCliArgs parses suite path, modes, filters, and options", () => {
  const parsed = parseCliArgs([
    "suites/mesh.yaml",
    "--materialise",
    "--replay",
    "--headed",
    "--out",
    "tmp/mats",
    "--base-url",
    "http://localhost:4321/",
    "--serve",
    "suites/dist",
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
    outDir: "tmp/mats",
    baseUrl: "http://localhost:4321/",
    serveDir: "suites/dist",
    tests: ["moved-file", "searched-file"],
    journeys: ["move"],
    executors: ["web-keyboard"],
    inputModes: ["keyboard"],
    cases: ["cancel-create"],
    plugins: ["./custom-plugins.ts"],
  });
});

test("parseCliArgs rejects missing suite and unknown flags", () => {
  assert.throws(() => parseCliArgs([]), /Missing path to a suite file/);
  assert.throws(
    () => parseCliArgs(["a.yaml", "b.yaml"]),
    /Expected one suite file/,
  );
  assert.throws(
    () => parseCliArgs(["a.yaml", "--verify"]),
    /Unknown option '--verify'/,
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
    execute: () =>
      Promise.resolve({ kind: "completed", steps: [], summary: "ok" }),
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
      checks: declared ? ["check"] : [],
      async execute() {
        performed.push(name);
        return {
          kind: "completed",
          steps: [
            {
              relationship: "r",
              performed: [],
              outcome: "entered",
              checks,
              trace: name,
            },
          ],
          summary: name,
        };
      },
      materialise: () => Promise.reject(new Error("unused")),
      verify: () => Promise.reject(new Error("unused")),
    };
  };
  const options = {
    materialise: false,
    replay: false,
    outDir: "",
  };
  const originalLog = console.log;
  console.log = () => {};
  try {
    await performRuns(
      [run("undeclared", undefined, false), run("regular", "passed")],
      options,
    );
    performed.length = 0;
    await assert.rejects(
      performRuns(
        [
          {
            ...run("crash"),
            execute: () =>
              Promise.resolve({
                kind: "failed",
                steps: [],
                error: new Error("no way through"),
              }),
          },
          run("finding", "failed"),
          run("never-checked"),
          run("regular", "passed"),
        ],
        { ...options, report },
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
    console.log = originalLog;
    rmSync(directory, { recursive: true });
  }
});

test("a live run says when the canonical route failed and the fallback stepped in", async () => {
  const lines: string[] = [];
  const originalLog = console.log;
  console.log = (line: string) => lines.push(line);
  const step = (relationship: string, message?: string): ExecutionStep => ({
    relationship,
    performed: [],
    outcome: "entered",
    trace: relationship,
    ...(message !== undefined && {
      canonicalFailure: {
        stepIndex: 0,
        relationship,
        message,
      },
    }),
  });
  try {
    await performRuns(
      [
        {
          test: "t",
          journey: "j",
          executor: "e",
          inputMode: "keyboard",
          checks: [],
          execute: () =>
            Promise.resolve({
              kind: "completed",
              steps: [step("walked"), step("recovered", "no focus")],
              summary: "done",
            }),
          materialise: () => Promise.reject(new Error("unused")),
          verify: () => Promise.reject(new Error("unused")),
        },
      ],
      { materialise: false, replay: false, outDir: "" },
    );
  } finally {
    console.log = originalLog;
  }
  assert.deepEqual(lines.slice(1), [
    "walked",
    "recovered",
    "   canonical failed (no focus): continued with the fallback",
    "✓ done",
  ]);
});

test("the report of a replay holds its path, also when it fails", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const report = join(directory, "report.json");
  const taken = [{ relationship: "taken", performed: [{ kind: "press" }] }];
  const run = (test: string, fails: boolean): Run => ({
    test,
    journey: "j",
    executor: "e",
    inputMode: "keyboard",
    checks: [],
    execute: () => Promise.reject(new Error("unused")),
    materialise: () => Promise.reject(new Error("unused")),
    verify: () =>
      Promise.resolve(
        fails
          ? { kind: "failed", steps: taken, error: new Error("stuck") }
          : {
              kind: "completed",
              steps: taken,
              result: {
                unverified: [],
                assumed: [],
                checks: [],
                canonicalFailures: [],
              },
            },
      ),
  });
  const runs = [run("passes", false), run("fails", true)];
  const originalLog = console.log;
  console.log = () => {};
  try {
    for (const item of runs)
      writeFileSync(join(directory, artifactFileName(item)), "{}");
    await assert.rejects(
      performRuns(runs, {
        materialise: false,
        replay: true,
        outDir: directory,
        report,
      }),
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
    console.log = originalLog;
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
