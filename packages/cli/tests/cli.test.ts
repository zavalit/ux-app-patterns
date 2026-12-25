import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { CheckResult } from "@ux-app-patterns/execution-model";
import type { Run } from "@ux-app-patterns/host";
import {
  artifactFileName,
  filterRuns,
  parseCliArgs,
  performRuns,
  runCli,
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
    expectedChecks: "passed",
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

test("performRuns rejects after all runs when a run crashes or a check differs from what the suite expects", async () => {
  const performed: string[] = [];
  const run = (
    name: string,
    expectedChecks: CheckResult["status"],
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
      expectedChecks,
      async execute(record) {
        performed.push(name);
        await record({
          relationship: "r",
          outcome: "entered",
          checks,
          trace: () => name,
        });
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
  const originalLog = console.log;
  console.log = () => {};
  try {
    await performRuns(
      [
        run("undeclared", "passed", undefined, false),
        run("regular", "passed", "passed"),
        run("defect-detected", "failed", "failed"),
      ],
      options,
    );
    performed.length = 0;
    await assert.rejects(
      performRuns(
        [
          {
            ...run("crash", "passed"),
            execute: () => Promise.reject(new Error("no way through")),
          },
          run("regression", "passed", "failed"),
          run("defect-missed", "failed", "passed"),
          run("never-checked", "passed"),
          run("defect-unchecked", "failed"),
          run("regular", "passed", "passed"),
        ],
        options,
      ),
      (error: Error) =>
        /5 of 6 runs/.test(error.message) &&
        /crash[^]*no way through[^]*regression[^]*defect-missed[^]*never-checked[^]*defect-unchecked/.test(
          error.message,
        ) &&
        !/regular/.test(error.message),
    );
    assert.equal(performed.length, 5);
  } finally {
    console.log = originalLog;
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
