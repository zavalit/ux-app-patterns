import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  type CheckResult,
  type ExecutionStep,
  type MaterialiseOutcome,
} from "@ux-app-patterns/execution-model";
import {
  findingsOf,
  LIVE_EXECUTION_OUTCOME_CONTRACT,
  loadSuite,
  MATERIALISE_OUTCOME_CONTRACT,
  readEvidenceCollection,
  readPersistedOutcome,
  REPLAY_OUTCOME_CONTRACT,
  RUN_CONTRACT,
  type ExecutionPhase,
  type ExecutionScope,
  type LoadedSuite,
  type Run,
} from "@ux-app-patterns/host";
import {
  artifactFileName,
  filterRuns,
  parseCliArgs,
  performRuns,
  runCli,
} from "../src/index.ts";
import { writeStubTrace } from "./stubs/trace.ts";

/** The path of a component in `stubs/`, which a suite may name like a package. */
const stub = (name: string) =>
  fileURLToPath(new URL(`stubs/${name}.ts`, import.meta.url));

type StubNames = Partial<
  Record<"model" | "resolver" | "executor" | "client", string>
>;

function stubSuiteFile({
  model = stub("model"),
  resolver = stub("resolver"),
  executor = stub("executor"),
  client = stub("client"),
}: StubNames = {}): string {
  return `
kind: suite
model: { use: ${JSON.stringify(model)} }
tests:
  t:
    journeys:
      - id: j
        source: model.yamlld
        select: urn:journey
        executor: web
        resolver: { use: ${JSON.stringify(resolver)} }
executors:
  web:
    use: ${JSON.stringify(executor)}
    inputMode: default
    client: { use: ${JSON.stringify(client)} }
`;
}

function stubSuite(
  rootDir: string,
): Pick<LoadedSuite, "executionId" | "rootDir"> {
  return { executionId: "test-exec", rootDir };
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
    tests: ["moved-file", "searched-file"],
    journeys: ["move"],
    executors: ["web-keyboard"],
    inputModes: ["keyboard"],
    cases: ["cancel-create"],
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
  assert.throws(
    () => parseCliArgs(["a.yaml", "--serve", "dist"]),
    /Unknown option '--serve'/,
  );
  assert.throws(
    () => parseCliArgs(["a.yaml", "--plugins", "registry.ts"]),
    /Unknown option '--plugins'/,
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
    const { execution, scopes } = readEvidenceCollection(exec2Root);
    assert.equal(execution.lifecycle, "finished");
    const decoded = scopes.map((scope) => {
      assert.equal(scope.availability, "complete");
      assert.deepEqual(scope.unpublished, []);
      const outcome = readPersistedOutcome(scope, scope.products[0]!);
      assert.equal(outcome.contract, LIVE_EXECUTION_OUTCOME_CONTRACT);
      assert.equal(outcome.session.kind, "completed");
      const tracePaths = scope.products
        .filter((product) => product.contract === "playwright/trace")
        .map((product) => relative(exec2Root, product.path));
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
    const { execution, scopes } = readEvidenceCollection(execRoot);
    assert.equal(execution.lifecycle, "finished");
    assert.deepEqual(
      scopes.map(({ id, availability }) => [id, availability]),
      [
        ["fails--j/replay", "complete"],
        ["passes--j/replay", "complete"],
      ],
    );
    const [fails, passes] = scopes.map((scope) => {
      const outcome = readPersistedOutcome(scope, scope.products[0]!);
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
    const traces = scopes
      .flatMap(({ products }) => products)
      .filter((product) => product.contract === "playwright/trace")
      .map((product) => relative(execRoot, product.path));
    assert.deepEqual(traces, [
      "fails--j/replay/playwright-trace.zip",
      "passes--j/replay/playwright-trace.zip",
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
    writeFileSync(join(directory, "mesh.yaml"), stubSuiteFile());
    await assert.rejects(
      runCli(["mesh.yaml", "--replay", "--out", "artifacts"], directory),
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
    const [scope] = readEvidenceCollection(execRoot).scopes;
    assert.equal(scope?.availability, "complete");
    const outcome = readPersistedOutcome(scope, scope.products[0]!);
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
      scope.products
        .filter((product) => product.contract === "playwright/trace")
        .map((product) => ({
          path: relative(execRoot, product.path),
          contract: product.contract,
        })),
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

test("materialise and replay skips what was not written, and an interruption keeps earlier evidence", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const execRoot = join(directory, "exec");
  const allocated: string[] = [];
  const used: string[] = [];
  const availabilities = () =>
    Object.fromEntries(
      readEvidenceCollection(execRoot).scopes.map((scope) => [
        scope.id,
        scope.availability,
      ]),
    );

  const run = (name: string, materialise: Run["materialise"]): Run => ({
    id: `${name}--j`,
    suiteExecution: "test-exec",
    test: name,
    journey: "j",
    executor: "e",
    inputMode: "keyboard",
    checks: [],
    allocateScope: (phase) => {
      const scope = stubScope(execRoot, `${name}--j`, phase);
      allocated.push(scope.directory.path);
      return scope;
    },
    execute: () => Promise.reject(new Error("unused")),
    materialise: (runOptions) => {
      used.push(runOptions!.artifacts!.path);
      return materialise(runOptions);
    },
    verify: async (_materialisation, runOptions) => {
      used.push(runOptions!.artifacts!.path);
      return {
        kind: "completed",
        result: {
          kind: "completed",
          steps: [],
          result: {
            unverified: [],
            assumed: [],
            checks: [],
            canonicalFailures: [],
          },
        },
        artifacts: [],
      };
    },
  });
  let atStart: Readonly<Record<string, string>> = {};
  const runs = [
    run("replays", async () => {
      atStart = availabilities();
      return {
        kind: "completed",
        result: {
          kind: "completed",
          steps: [],
          materialisation: {
            version: 4,
            entry: "urn:entry",
            inputMode: "keyboard",
            opening: [],
            relationships: [],
          },
        },
        artifacts: [],
      };
    }),
    run("unwritten", async () => ({
      kind: "completed",
      result: { kind: "failed", steps: [], error: new Error("no way through") },
      artifacts: [],
    })),
    // The session itself resolves; it breaks only once the host reads its result.
    run("interrupted", async () => ({
      kind: "completed",
      get result(): MaterialiseOutcome {
        throw new Error("connection lost");
      },
      artifacts: [],
    })),
  ];

  const originalLog = console.log;
  console.log = () => {};
  try {
    await assert.rejects(
      performRuns(runs, {
        materialise: true,
        replay: true,
        outDir: join(directory, "documents"),
        suite: stubSuite(execRoot),
      }),
      (error: Error) =>
        /1 of 3 runs failed:\n {2}unwritten[^\n]*no way through\nconnection lost$/.test(
          error.message,
        ),
    );
    assert.deepEqual(atStart, {
      "replays--j/materialise": "in-progress",
      "replays--j/replay": "planned",
      "unwritten--j/materialise": "planned",
      "unwritten--j/replay": "planned",
      "interrupted--j/materialise": "planned",
      "interrupted--j/replay": "planned",
    });
    // Every scope is allocated once, and the operations consume exactly those.
    assert.equal(allocated.length, 6);
    assert.equal(new Set(allocated).size, 6);
    assert.deepEqual(
      used,
      [
        "replays--j/materialise",
        "replays--j/replay",
        "unwritten--j/materialise",
        "interrupted--j/materialise",
      ].map((id) => join(execRoot, id)),
    );

    const { execution, scopes } = readEvidenceCollection(execRoot);
    assert.equal(execution.lifecycle, "interrupted");
    assert.deepEqual(availabilities(), {
      "replays--j/materialise": "complete",
      "replays--j/replay": "complete",
      "unwritten--j/materialise": "complete",
      "unwritten--j/replay": "skipped",
      "interrupted--j/materialise": "interrupted",
      "interrupted--j/replay": "planned",
    });
    // What earlier runs published is untouched and still decodes.
    assert.deepEqual(
      scopes.flatMap((scope) =>
        scope.products
          .filter((product) => product.contract !== RUN_CONTRACT)
          .map((product) => {
            const outcome = readPersistedOutcome(scope, product);
            return [outcome.scope, outcome.contract];
          }),
      ),
      [
        ["replays--j/materialise", MATERIALISE_OUTCOME_CONTRACT],
        ["replays--j/replay", REPLAY_OUTCOME_CONTRACT],
        ["unwritten--j/materialise", MATERIALISE_OUTCOME_CONTRACT],
      ],
    );
    // Every scope says what it is for, also when it was skipped or never reached.
    assert.deepEqual(
      scopes.map(({ id, products }) => [
        id,
        products.filter(({ contract }) => contract === RUN_CONTRACT).length,
      ]),
      Object.keys(atStart)
        .sort()
        .map((id) => [id, 1]),
    );
    assert.deepEqual(
      scopes.flatMap(({ unpublished }) => unpublished),
      [],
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
  writeFileSync(suiteFile, stubSuiteFile());
  try {
    const invocations: string[] = [];
    for (let count = 0; count < 2; count++) {
      const suite = await loadSuite(suiteFile, { artifactsDir: artifactsRoot });
      const { artifacts } = await suite.runs[0]!.execute();
      assert.equal(artifacts.length, 1);
      const [invocation, runId, phase, ...file] = relative(
        artifactsRoot,
        artifacts[0]!.path,
      ).split("/");
      assert.equal(invocation, suite.executionId);
      assert.equal(runId, suite.runs[0]!.id);
      assert.equal(phase, "execute");
      assert.deepEqual(file, ["playwright-trace.zip"]);
      invocations.push(invocation!);
    }
    assert.notEqual(invocations[0], invocations[1]);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("a suite is refused when a name leads to no module, to no component, to one of another role, or to one that does not state what it fits", async () => {
  const directory = mkdtempSync(join(tmpdir(), "cli-"));
  const suiteFile = join(directory, "mesh.yaml");
  const refused = async (names: StubNames, message: RegExp) => {
    writeFileSync(suiteFile, stubSuiteFile(names));
    await assert.rejects(loadSuite(suiteFile), message);
  };
  try {
    await refused(
      { resolver: "@test/missing" },
      /Cannot resolve resolver @test\/missing from .*mesh\.yaml: Cannot find module/,
    );
    const withoutComponent = fileURLToPath(
      new URL("../src/args.ts", import.meta.url),
    );
    await refused(
      { model: withoutComponent },
      /args\.ts does not export a component by default/,
    );
    await refused(
      { executor: stub("client") },
      /client\.ts has the role client, expected executor/,
    );
    // Two components that both state nothing must not count as compatible.
    const stating = (name: string, id: string) => {
      const file = join(directory, `${name}.mjs`);
      const source = JSON.stringify(pathToFileURL(stub(name)).href);
      writeFileSync(
        file,
        `import component from ${source};\nexport default { ...component, modelContract: ${id} };\n`,
      );
      return file;
    };
    const resolver = stating("resolver", "{}");
    await refused(
      { model: stating("model", "{}"), resolver },
      /Model .*model\.mjs states no contract id/,
    );
    await refused(
      { resolver },
      /Journey j: resolver .*resolver\.mjs states no contract id/,
    );
  } finally {
    rmSync(directory, { recursive: true });
  }
});
