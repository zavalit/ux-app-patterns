import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  contract,
  type CheckResult,
  type ExecutionStep,
} from "@ux-app-patterns/execution-model";
import {
  loadSuite,
  type ExecutionPhase,
  type ExecutionScope,
  type LoadedSuite,
  type Registry,
  type Run,
} from "@ux-app-patterns/host";
import {
  artifactFileName,
  filterRuns,
  parseCliArgs,
  performRuns,
  runCli,
  type RunReport,
} from "../src/index.ts";

function stubSuite(
  rootDir: string,
): Pick<LoadedSuite, "executionId" | "rootDir" | "manifestPath"> {
  return {
    executionId: "test-exec",
    rootDir,
    manifestPath: join(rootDir, "manifest.json"),
  };
}

function stubScope(
  rootDir: string,
  runId: string,
  phase: ExecutionPhase,
): ExecutionScope {
  return {
    id: `${runId}/${phase}`,
    suiteExecution: "test-exec",
    runId,
    phase,
    directory: { path: join(rootDir, runId, phase) },
  };
}

function writeStubTrace(scopeDir: string): string {
  mkdirSync(scopeDir, { recursive: true });
  const file = join(scopeDir, "playwright-trace.zip");
  writeFileSync(file, "stub-trace");
  return file;
}

test("parseCliArgs parses suite path, modes, filters, and options", () => {
  const parsed = parseCliArgs([
    "suites/mesh.yaml",
    "--materialise",
    "--replay",
    "--headed",
    "--out",
    "tmp/mats",
    "--artifacts",
    "tmp/runs",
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
    artifactsDir: "tmp/runs",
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
    id: `${fields.test}--${fields.journey}`,
    suiteExecution: "test-exec",
    ...fields,
    checks: [],
    allocateScope: (phase) =>
      stubScope("/tmp/unused", `${fields.test}--${fields.journey}`, phase),
    execute: () =>
      Promise.resolve({
        kind: "completed",
        result: { kind: "completed", steps: [], summary: "ok" },
        artifacts: [],
      }),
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
  const exec1Root = join(directory, "exec-1");
  const exec2Root = join(directory, "exec-2");
  const report = join(directory, "report.json");
  let activeRoot = exec1Root;
  const run = (
    name: string,
    status?: CheckResult["status"],
    declared = true,
  ): Run => {
    const checks: CheckResult[] = status
      ? [{ checkId: "check", kind: "kind", status }]
      : [];
    return {
      id: `${name}--j`,
      suiteExecution: "test-exec",
      test: name,
      journey: "j",
      executor: "e",
      inputMode: "keyboard",
      checks: declared ? ["check"] : [],
      allocateScope: (phase) => stubScope(activeRoot, `${name}--j`, phase),
      async execute() {
        performed.push(name);
        return {
          kind: "completed",
          result: {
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
          },
          artifacts: [],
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
      { ...options, suite: stubSuite(exec1Root) },
    );
    performed.length = 0;
    activeRoot = exec2Root;
    let crashTracePath = "";
    await assert.rejects(
      performRuns(
        [
          {
            ...run("crash"),
            execute: async (runOptions) => {
              crashTracePath = writeStubTrace(runOptions!.artifacts!.path);
              return {
                kind: "completed",
                result: {
                  kind: "failed",
                  steps: [],
                  failedStep: {
                    stepIndex: 0,
                    relationship: "r",
                    performed: [{ kind: "press", detail: "Enter" }],
                  },
                  error: new Error("no way through"),
                },
                artifacts: [
                  {
                    path: crashTracePath,
                    contract: "playwright/trace",
                  },
                ],
              };
            },
          },
          run("finding", "failed"),
          run("never-checked"),
          run("regular", "passed"),
        ],
        { ...options, suite: stubSuite(exec2Root), report },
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
    ) as readonly RunReport[];
    assert.deepEqual(
      reported.map(
        ({
          test,
          status,
          declaredChecks,
          findings,
          steps,
          failedStep,
          artifacts,
          error,
        }) => [
          test,
          status,
          declaredChecks,
          findings,
          steps.flatMap(({ checks = [] }) =>
            checks.map(({ status }) => status),
          ),
          failedStep?.performed.map(({ kind }) => kind),
          artifacts.map(({ path }) => path),
          error,
        ],
      ),
      [
        [
          "crash",
          "failed",
          ["check"],
          [],
          [],
          ["press"],
          [crashTracePath],
          "no way through",
        ],
        [
          "finding",
          "failed",
          ["check"],
          ["check failed"],
          ["failed"],
          undefined,
          [],
          undefined,
        ],
        [
          "never-checked",
          "failed",
          ["check"],
          ["check never ran"],
          [],
          undefined,
          [],
          undefined,
        ],
        [
          "regular",
          "passed",
          ["check"],
          [],
          ["passed"],
          undefined,
          [],
          undefined,
        ],
      ],
    );
  } finally {
    console.log = originalLog;
    rmSync(directory, { recursive: true });
  }
});

test("a live run says when the canonical route failed and the fallback stepped in", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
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
          id: "t--j",
          suiteExecution: "test-exec",
          test: "t",
          journey: "j",
          executor: "e",
          inputMode: "keyboard",
          checks: [],
          allocateScope: (phase) => stubScope(directory, "t--j", phase),
          execute: () =>
            Promise.resolve({
              kind: "completed",
              result: {
                kind: "completed",
                steps: [step("walked"), step("recovered", "no focus")],
                summary: "done",
              },
              artifacts: [],
            }),
          materialise: () => Promise.reject(new Error("unused")),
          verify: () => Promise.reject(new Error("unused")),
        },
      ],
      {
        materialise: false,
        replay: false,
        outDir: "",
        suite: stubSuite(directory),
      },
    );
  } finally {
    console.log = originalLog;
    rmSync(directory, { recursive: true, force: true });
  }
  assert.deepEqual(lines.slice(1, 5), [
    "walked",
    "recovered",
    "   canonical failed (no focus): continued with the fallback",
    "✓ done",
  ]);
});

test("the report of a replay holds its path, failedStep, status, and artifacts, also when it fails", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const execRoot = join(directory, "exec");
  const report = join(directory, "report.json");
  const taken = [{ relationship: "taken", performed: [{ kind: "press" }] }];
  const tracePaths: Record<string, string> = {};
  const run = (test: string, fails: boolean): Run => ({
    id: `${test}--j`,
    suiteExecution: "test-exec",
    test,
    journey: "j",
    executor: "e",
    inputMode: "keyboard",
    checks: [],
    allocateScope: (phase) => stubScope(execRoot, `${test}--j`, phase),
    execute: () => Promise.reject(new Error("unused")),
    materialise: () => Promise.reject(new Error("unused")),
    verify: async (_mat, runOptions) => {
      const tracePath = writeStubTrace(runOptions!.artifacts!.path);
      tracePaths[test] = tracePath;
      return {
        kind: "completed",
        result: fails
          ? {
              kind: "failed",
              steps: taken,
              failedStep: {
                stepIndex: 1,
                relationship: "next",
                performed: [{ kind: "activate" }],
              },
              error: new Error("stuck"),
            }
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
        artifacts: [{ path: tracePath, contract: "playwright/trace" }],
      };
    },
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
        suite: stubSuite(execRoot),
      }),
      /1 of 2 runs/,
    );
    const steps = [{ relationship: "taken", performed: [{ kind: "press" }] }];
    const [passes, fails] = JSON.parse(
      readFileSync(report, "utf8"),
    ) as readonly RunReport[];
    assert.equal(passes?.status, "passed");
    assert.deepEqual(passes?.replayed, {
      status: "passed",
      materialisationPath: join(directory, artifactFileName(runs[0]!)),
      steps,
      unverified: [],
      assumed: [],
      findings: [],
      artifacts: [{ path: tracePaths.passes!, contract: "playwright/trace" }],
    });
    assert.equal(fails?.status, "failed");
    assert.deepEqual(fails?.replayed, {
      status: "failed",
      materialisationPath: join(directory, artifactFileName(runs[1]!)),
      steps,
      failedStep: {
        stepIndex: 1,
        relationship: "next",
        performed: [{ kind: "activate" }],
      },
      findings: [],
      artifacts: [{ path: tracePaths.fails!, contract: "playwright/trace" }],
      error: "stuck",
    });
    assert.equal(fails?.error, undefined);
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

test("materialisation write failure preserves collected steps, artifacts, and lifecycleErrors without claiming materialisationPath", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const execRoot = join(directory, "exec");
  const report = join(directory, "report.json");
  // Place a regular file where outDir expects a directory so writing the artifact fails.
  const blockedOutDir = join(directory, "blocked");
  writeFileSync(blockedOutDir, "not a directory");
  let tracePath = "";
  const originalLog = console.log;
  console.log = () => {};
  try {
    await assert.rejects(
      performRuns(
        [
          {
            id: "t--j",
            suiteExecution: "test-exec",
            test: "t",
            journey: "j",
            executor: "e",
            inputMode: "keyboard",
            checks: [],
            allocateScope: (phase) => stubScope(execRoot, "t--j", phase),
            execute: () => Promise.reject(new Error("unused")),
            materialise: async (runOptions) => {
              tracePath = writeStubTrace(runOptions!.artifacts!.path);
              return {
                kind: "completed",
                result: {
                  kind: "completed",
                  steps: [
                    {
                      relationship: "urn:rel",
                      performed: [{ kind: "press", detail: "Enter" }],
                      outcome: "entered",
                      trace: "step",
                    },
                  ],
                  materialisation: {
                    version: 4,
                    entry: "urn:entry",
                    inputMode: "keyboard",
                    opening: [],
                    relationships: [],
                  },
                },
                artifacts: [{ path: tracePath, contract: "playwright/trace" }],
                lifecycleErrors: ["browser close: already closed"],
              };
            },
            verify: () => Promise.reject(new Error("unused")),
          },
        ],
        {
          materialise: true,
          replay: false,
          outDir: blockedOutDir,
          report,
          suite: stubSuite(execRoot),
        },
      ),
      /1 of 1 runs/,
    );
    const [entry] = JSON.parse(
      readFileSync(report, "utf8"),
    ) as readonly RunReport[];
    assert.equal(entry?.status, "failed");
    assert.equal(entry?.materialisationPath, undefined);
    assert.equal(entry?.steps.length, 1);
    assert.deepEqual(entry?.artifacts, [
      { path: tracePath, contract: "playwright/trace" },
    ]);
    assert.deepEqual(entry?.lifecycleErrors, ["browser close: already closed"]);
    assert.ok(entry?.error);
  } finally {
    console.log = originalLog;
    rmSync(directory, { recursive: true });
  }
});

test("explicit artifactsDir still isolates invocations and unique runs underneath it", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const suiteFile = join(directory, "mesh.yaml");
  const artifactsRoot = join(directory, "results");
  writeFileSync(
    suiteFile,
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
  const seenPaths: string[] = [];
  const modelContract = contract("test-model/v1");
  const platformContract = contract("test-platform/v1");
  const registry: Registry = {
    "test/model": {
      kind: "model",
      modelContract,
      create: () => ({
        modelContract,
        prepare: ({ select }) => [
          {
            entry: select,
            execute: async () => ({
              kind: "completed",
              steps: [],
              summary: "ok",
            }),
            materialise: () => Promise.reject(new Error("unused")),
          },
        ],
      }),
    },
    "test/resolver": { kind: "resolver", modelContract, create: () => ({}) },
    "test/executor": {
      kind: "executor",
      platformContract,
      supportedInputModes: ["default"],
      create: ({ inputMode }) => ({
        inputMode,
        async withSession(_entry, work, options) {
          if (options?.artifacts?.path) seenPaths.push(options.artifacts.path);
          return {
            kind: "completed",
            result: await work({
              inputMode,
              timeoutMs: 10,
              read: async () => undefined,
              perform: async () => ({ kind: "succeeded", performed: [] }),
            }),
            artifacts: [],
          };
        },
      }),
      defaultStrategy: () => ({
        derive: async () => ({ steps: [] }),
      }),
    },
    "test/client": {
      kind: "client",
      create: () => ({ urlOf: () => "http://localhost/" }),
    },
  };
  try {
    const firstSuite = loadSuite(suiteFile, registry, {
      artifactsDir: artifactsRoot,
    });
    const secondSuite = loadSuite(suiteFile, registry, {
      artifactsDir: artifactsRoot,
    });
    assert.notEqual(firstSuite.executionId, secondSuite.executionId);
    const [first] = firstSuite.runs;
    const [second] = secondSuite.runs;
    await first!.execute();
    await second!.execute();
    assert.equal(seenPaths.length, 2);
    const [p1, p2] = seenPaths;
    assert.notEqual(p1, p2);
    for (const allocated of seenPaths) {
      assert.ok(allocated.startsWith(`${artifactsRoot}/`));
      const relativeParts = allocated
        .slice(artifactsRoot.length + 1)
        .split("/");
      // <invocationId>/<runId>/execute
      assert.equal(relativeParts.length, 3);
      assert.equal(relativeParts[2], "execute");
    }
    const inv1 = p1!.slice(artifactsRoot.length + 1).split("/")[0];
    const inv2 = p2!.slice(artifactsRoot.length + 1).split("/")[0];
    assert.notEqual(inv1, inv2);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
