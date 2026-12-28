import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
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
  findingsOf,
  LIVE_EXECUTION_OUTCOME_CONTRACT,
  loadSuite,
  MATERIALISE_OUTCOME_CONTRACT,
  readEvidenceCollection,
  readPersistedOutcome,
  REPLAY_OUTCOME_CONTRACT,
  resolveEvidencePath,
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
  assert.throws(
    () => parseCliArgs(["a.yaml", "--report", "out.json"]),
    /Unknown option '--report'/,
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

test("performRuns rejects after all runs when a run crashes, a check has a finding, or a declared check never ran, and preserves persisted evidence", async () => {
  const performed: string[] = [];
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const exec1Root = join(directory, "exec-1");
  const exec2Root = join(directory, "exec-2");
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
    await assert.rejects(
      performRuns(
        [
          {
            ...run("crash"),
            execute: async (runOptions) => {
              const crashTracePath = writeStubTrace(
                runOptions!.artifacts!.path,
              );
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
        { ...options, suite: stubSuite(exec2Root) },
      ),
      (error: Error) =>
        /3 of 4 runs/.test(error.message) &&
        /crash[^]*no way through[^]*finding[^]*never-checked/.test(
          error.message,
        ) &&
        !/regular/.test(error.message),
    );
    assert.equal(performed.length, 3);
    const { rootDir, collection } = readEvidenceCollection(exec2Root);
    assert.equal(collection.availability, "complete");
    const outcomeEntries = collection.entries.filter(
      (entry) => entry.contract === LIVE_EXECUTION_OUTCOME_CONTRACT,
    );
    const decoded = outcomeEntries.map((entry) => {
      const outcome = readPersistedOutcome(rootDir, entry);
      assert.equal(outcome.contract, LIVE_EXECUTION_OUTCOME_CONTRACT);
      assert.equal(outcome.session.kind, "completed");
      const tracePaths = collection.entries
        .filter(
          (other) =>
            other.scope === entry.scope &&
            other.contract === "playwright/trace",
        )
        .map((other) => {
          assert.ok(
            statSync(resolveEvidencePath(rootDir, other.path)).isFile(),
          );
          return other.path;
        });
      const result = outcome.session.outcome;
      const checks = result.steps.flatMap(({ checks = [] }) => checks);
      return [
        outcome.run.test,
        result.kind,
        outcome.run.checks,
        result.kind === "completed" ? findingsOf(outcome.run, checks) : [],
        checks.map(({ status }) => status),
        result.kind === "failed"
          ? result.failedStep?.performed.map(({ kind }) => kind)
          : undefined,
        tracePaths,
        result.kind === "failed" ? result.error.message : undefined,
      ];
    });
    assert.deepEqual(decoded, [
      [
        "crash",
        "failed",
        ["check"],
        [],
        [],
        ["press"],
        ["crash--j/execute/playwright-trace.zip"],
        "no way through",
      ],
      [
        "finding",
        "completed",
        ["check"],
        ["check failed"],
        ["failed"],
        undefined,
        [],
        undefined,
      ],
      [
        "never-checked",
        "completed",
        ["check"],
        ["check never ran"],
        [],
        undefined,
        [],
        undefined,
      ],
      [
        "regular",
        "completed",
        ["check"],
        [],
        ["passed"],
        undefined,
        [],
        undefined,
      ],
    ]);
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

test("replay evidence preserves path, failedStep, outcomes, and artifacts, also when it fails", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const execRoot = join(directory, "exec");
  const taken = [{ relationship: "taken", performed: [{ kind: "press" }] }];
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
        suite: stubSuite(execRoot),
      }),
      /1 of 2 runs/,
    );
    const { rootDir, collection } = readEvidenceCollection(execRoot);
    assert.equal(collection.availability, "complete");
    const replayEntries = collection.entries.filter(
      (entry) => entry.contract === REPLAY_OUTCOME_CONTRACT,
    );
    assert.equal(replayEntries.length, 2);
    const [passes, fails] = replayEntries.map((entry) => {
      const outcome = readPersistedOutcome(rootDir, entry);
      assert.equal(outcome.contract, REPLAY_OUTCOME_CONTRACT);
      return outcome;
    });
    assert.equal(
      passes?.materialisationPath,
      join(directory, artifactFileName(runs[0]!)),
    );
    assert.deepEqual(passes?.session, {
      kind: "completed",
      outcome: {
        kind: "completed",
        steps: taken,
        result: {
          unverified: [],
          assumed: [],
          checks: [],
          canonicalFailures: [],
        },
      },
    });
    assert.equal(
      fails?.materialisationPath,
      join(directory, artifactFileName(runs[1]!)),
    );
    assert.deepEqual(fails?.session, {
      kind: "completed",
      outcome: {
        kind: "failed",
        steps: taken,
        failedStep: {
          stepIndex: 1,
          relationship: "next",
          performed: [{ kind: "activate" }],
        },
        error: { name: "Error", message: "stuck" },
      },
    });
    const traces = collection.entries
      .filter((entry) => entry.contract === "playwright/trace")
      .map((entry) => entry.path);
    assert.deepEqual(traces, [
      "passes--j/replay/playwright-trace.zip",
      "fails--j/replay/playwright-trace.zip",
    ]);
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

test("materialisation write failure preserves collected steps, artifacts, and lifecycleErrors with a failed write outcome", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const execRoot = join(directory, "exec");
  // Place a regular file where outDir expects a directory so writing the artifact fails.
  const blockedOutDir = join(directory, "blocked");
  writeFileSync(blockedOutDir, "not a directory");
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
              const tracePath = writeStubTrace(runOptions!.artifacts!.path);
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
          suite: stubSuite(execRoot),
        },
      ),
      /1 of 1 runs/,
    );
    const { rootDir, collection } = readEvidenceCollection(execRoot);
    assert.equal(collection.availability, "complete");
    const outcomeEntry = collection.entries.find(
      (entry) => entry.contract === MATERIALISE_OUTCOME_CONTRACT,
    );
    assert.ok(outcomeEntry);
    const outcome = readPersistedOutcome(rootDir, outcomeEntry);
    assert.equal(outcome.contract, MATERIALISE_OUTCOME_CONTRACT);
    assert.equal(outcome.session.kind, "completed");
    assert.equal(outcome.session.outcome.kind, "completed");
    assert.equal(outcome.session.outcome.steps.length, 1);
    assert.equal(outcome.session.outcome.write.kind, "failed");
    assert.ok(outcome.session.outcome.write.error.message);
    assert.deepEqual(outcome.lifecycleErrors, [
      "browser close: already closed",
    ]);
    assert.deepEqual(
      collection.entries
        .filter((entry) => entry.contract === "playwright/trace")
        .map((entry) => ({ path: entry.path, contract: entry.contract })),
      [
        {
          path: "t--j/materialise/playwright-trace.zip",
          contract: "playwright/trace",
        },
      ],
    );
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
