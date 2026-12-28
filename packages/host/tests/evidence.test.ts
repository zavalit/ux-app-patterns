import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  contract,
  type ExecutionStep,
  type Materialisation,
  type SessionResult,
  type ExecutionOutcome,
  type MaterialiseOutcome,
  type MaterialisationOutcome,
} from "@ux-app-patterns/execution-model";
import {
  createCollection,
  decodeLiveExecutionOutcome,
  decodeManifest,
  decodeMaterialiseOutcome,
  decodePersistedOutcome,
  decodeReplayOutcome,
  encodeLiveExecutionNotStarted,
  encodeLiveExecutionOutcome,
  encodeMaterialiseOutcome,
  encodeReplayNotStarted,
  encodeReplayOutcome,
  entriesByContract,
  entriesByScope,
  EVIDENCE_MANIFEST_CONTRACT,
  LIVE_EXECUTION_OUTCOME_CONTRACT,
  loadSuite,
  MATERIALISE_OUTCOME_CONTRACT,
  openEvidenceStore,
  readEvidenceCollection,
  readPersistedOutcome,
  registerEvidence,
  REPLAY_OUTCOME_CONTRACT,
  resolveEvidencePath,
  runIdentityOf,
  setCollectionAvailability,
  setScopeAvailability,
  type ExecutionScope,
  type Registry,
} from "../src/index.ts";

function makeScope(
  rootDir: string,
  runId: string,
  phase: ExecutionScope["phase"],
): ExecutionScope {
  return {
    id: `${runId}/${phase}`,
    suiteExecution: "exec-001",
    runId,
    phase,
    directory: { path: join(rootDir, runId, phase) },
  };
}

test("EvidenceCollection is journey-agnostic, supports arbitrary native formats, and fails closed on invalid manifests", () => {
  let collection = createCollection("exec-001", [
    "infra/db/acquire",
    "run-1/execute",
  ]);
  assert.equal(collection.availability, "in-progress");
  assert.deepEqual(collection.scopes, [
    { id: "infra/db/acquire", availability: "planned" },
    { id: "run-1/execute", availability: "planned" },
  ]);

  // Register arbitrary infrastructure and native formats without modifying EvidenceCollection.
  collection = setScopeAvailability(
    collection,
    "infra/db/acquire",
    "in-progress",
  );
  collection = registerEvidence(collection, {
    scope: "infra/db/acquire",
    path: "infra/db/acquire/container.log",
    contract: "text/plain;charset=utf-8",
    mediaType: "text/plain",
    producer: { name: "docker-provider", version: "0.2.0" },
    availability: "complete",
  });
  collection = setScopeAvailability(collection, "infra/db/acquire", "complete");

  collection = setScopeAvailability(collection, "run-1/execute", "in-progress");
  collection = registerEvidence(collection, {
    scope: "run-1/execute",
    path: "run-1/execute/network.har",
    contract: "har/v1.2",
    mediaType: "application/json",
    producer: { name: "custom-browser", version: "2.1.0" },
    availability: "complete",
  });
  collection = setScopeAvailability(collection, "run-1/execute", "complete");
  collection = setCollectionAvailability(collection, "complete");

  const roundTripped = decodeManifest(JSON.parse(JSON.stringify(collection)));
  assert.deepEqual(roundTripped, collection);
  assert.equal(entriesByScope(roundTripped, "infra/db/acquire").length, 1);
  assert.equal(entriesByContract(roundTripped, "har/v1.2").length, 1);

  // Fail-closed validation checks.
  assert.throws(
    () =>
      registerEvidence(collection, {
        scope: "undeclared/scope",
        path: "undeclared/scope/file.json",
        contract: "example/v1",
        availability: "complete",
      }),
    /undeclared execution scope/,
  );
  for (const badPath of [
    "/abs/path.json",
    "../escape.json",
    "a/../b.json",
    "a\\b.json",
    "a//b.json",
    "",
  ]) {
    assert.throws(
      () =>
        registerEvidence(collection, {
          scope: "run-1/execute",
          path: badPath,
          contract: "example/v1",
          availability: "complete",
        }),
      /portable POSIX relative path|empty|non-empty/,
    );
  }
  assert.throws(
    () =>
      decodeManifest({
        ...collection,
        version: 2,
      }),
    /Unsupported evidence manifest version/,
  );
  assert.throws(
    () =>
      decodeManifest({
        ...collection,
        contract: "wrong/contract",
      }),
    /Unsupported evidence manifest contract/,
  );
  assert.throws(
    () =>
      decodeManifest({
        version: 1,
        contract: EVIDENCE_MANIFEST_CONTRACT,
        suiteExecution: "exec-001",
        availability: "complete",
        scopes: [{ id: "run-1/execute", availability: "complete" }],
        entries: [
          {
            scope: "other/scope",
            path: "other/scope/a.json",
            contract: "x/v1",
            availability: "complete",
          },
        ],
      }),
    /undeclared scope/,
  );
});

test("distinct live, materialise, and replay outcome contracts preserve full domain semantics and decode fail-closed", () => {
  const dir = mkdtempSync(join(tmpdir(), "host-contracts-"));
  try {
    const run = runIdentityOf({
      id: "run-1",
      test: "focus-restore",
      journey: "dialog-returns",
      caseId: "urn:a -> urn:b",
      executor: "web-keyboard",
      inputMode: "keyboard",
      checks: ["focus-restore"],
    });

    const fullStep: ExecutionStep = {
      relationship: "urn:rel:open",
      performed: [
        { kind: "press", detail: "Enter", role: "button", name: "New" },
      ],
      canonicalFailure: {
        stepIndex: 0,
        relationship: "urn:rel:open",
        message: "canonical missed",
      },
      checks: [
        {
          checkId: "focus-restore",
          kind: "focus/restore",
          status: "passed",
        },
      ],
      outcome: "entered urn:dialog",
      trace: "press Enter -> urn:dialog",
      materialisation: {
        relationship: "urn:rel:open",
        source: "urn:home",
        destination: "urn:dialog",
        direction: "forward",
        before: [
          {
            subject: "urn:home",
            locators: [
              {
                kind: "accessible",
                locator: "urn:loc:home",
                role: "main",
                features: {},
                relations: [],
                within: [],
              },
            ],
          },
        ],
        interaction: {
          inputMode: "keyboard",
          steps: [{ kind: "press", params: { key: "Enter" } }],
        },
        after: [
          {
            subject: "urn:dialog",
            locators: [
              {
                kind: "custom",
                locator: "urn:loc:dialog",
                extensions: { css: "[role=dialog]" },
                within: [],
              },
            ],
          },
        ],
        effect: { id: "urn:eff:1", standing: "unverified" },
      },
    };

    // 1. Live execution outcome preserves full ExecutionStep (not reduced to TakenStep).
    const liveScope = makeScope(dir, "run-1", "execute");
    const liveSession: SessionResult<ExecutionOutcome> = {
      kind: "completed",
      result: {
        kind: "completed",
        steps: [fullStep],
        summary: "completed dialog-returns",
      },
      artifacts: [],
      lifecycleErrors: ["cleanup warning"],
    };
    const encodedLive = encodeLiveExecutionOutcome(liveScope, run, liveSession);
    const decodedLive = decodeLiveExecutionOutcome(
      JSON.parse(JSON.stringify(encodedLive)),
    );
    assert.equal(decodedLive.contract, LIVE_EXECUTION_OUTCOME_CONTRACT);
    assert.equal(decodedLive.session.kind, "completed");
    assert.equal(decodedLive.session.outcome.kind, "completed");
    assert.deepEqual(decodedLive.session.outcome.steps[0], fullStep);
    assert.deepEqual(decodedLive.lifecycleErrors, ["cleanup warning"]);

    // 2. Materialise outcome preserves ExecutionStep and separates operationalError from semantic steps.
    const matScope = makeScope(dir, "run-1", "materialise");
    const mat: Materialisation = {
      version: 4,
      entry: "urn:home",
      inputMode: "keyboard",
      opening: [],
      relationships: [],
    };
    const matSession: SessionResult<MaterialiseOutcome> = {
      kind: "completed",
      result: {
        kind: "completed",
        steps: [fullStep],
        materialisation: mat,
      },
      artifacts: [],
    };
    const encodedMat = encodeMaterialiseOutcome(matScope, run, matSession, {
      operationalError: new Error("EACCES writing reusable materialisation"),
    });
    const decodedMat = decodeMaterialiseOutcome(
      JSON.parse(JSON.stringify(encodedMat)),
    );
    assert.equal(decodedMat.contract, MATERIALISE_OUTCOME_CONTRACT);
    assert.equal(decodedMat.session.kind, "completed");
    assert.equal(decodedMat.session.outcome.kind, "completed");
    assert.equal(decodedMat.session.outcome.materialisationPath, undefined);
    assert.equal(decodedMat.session.outcome.steps[0]?.trace, fullStep.trace);
    assert.match(decodedMat.operationalError?.message ?? "", /EACCES/);

    // 3. Replay outcome preserves MaterialisationResult and not-started preflight failures.
    const replayScope = makeScope(dir, "run-1", "replay");
    const replaySession: SessionResult<MaterialisationOutcome> = {
      kind: "completed",
      result: {
        kind: "completed",
        steps: [
          { relationship: "urn:rel:open", performed: fullStep.performed },
        ],
        result: {
          unverified: ["urn:eff:1"],
          assumed: ["urn:a:1"],
          checks: fullStep.checks!,
          canonicalFailures: [fullStep.canonicalFailure!],
        },
      },
      artifacts: [],
    };
    const encodedReplay = encodeReplayOutcome(replayScope, run, replaySession, {
      materialisationPath: "/tmp/mats/run.json",
    });
    const decodedReplay = decodeReplayOutcome(
      JSON.parse(JSON.stringify(encodedReplay)),
    );
    assert.equal(decodedReplay.contract, REPLAY_OUTCOME_CONTRACT);
    assert.equal(decodedReplay.materialisationPath, "/tmp/mats/run.json");
    assert.equal(decodedReplay.session.kind, "completed");
    assert.equal(decodedReplay.session.outcome.kind, "completed");
    assert.deepEqual(decodedReplay.session.outcome.result.unverified, [
      "urn:eff:1",
    ]);

    const notStarted = encodeReplayNotStarted(
      replayScope,
      run,
      new Error("Materialisation artifact not found"),
      "/tmp/mats/missing.json",
    );
    const decodedNotStarted = decodePersistedOutcome(
      JSON.parse(JSON.stringify(notStarted)),
    );
    assert.equal(decodedNotStarted.contract, REPLAY_OUTCOME_CONTRACT);
    assert.equal(decodedNotStarted.session.kind, "not-started");
    assert.match(decodedNotStarted.session.error.message, /not found/);

    const liveNotStarted = encodeLiveExecutionNotStarted(
      liveScope,
      run,
      new Error("rejected upfront"),
    );
    assert.equal(
      decodeLiveExecutionOutcome(JSON.parse(JSON.stringify(liveNotStarted)))
        .session.kind,
      "not-started",
    );

    // 4. Fail-closed decoding rejects tampered versions and unknown contracts.
    assert.throws(
      () => decodePersistedOutcome({ ...encodedLive, version: 99 }),
      /Unsupported mesh\/execution-outcome\/v1 version/,
    );
    assert.throws(
      () => decodePersistedOutcome({ ...encodedLive, contract: "unknown/v1" }),
      /Unsupported Mesh outcome contract/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("EvidenceStore preserves completed evidence across persistence failures and directory relocation", () => {
  const base = mkdtempSync(join(tmpdir(), "host-store-"));
  try {
    const execRoot = join(base, "exec-001");
    const manifestPath = join(execRoot, "manifest.json");
    const scope1 = makeScope(execRoot, "run-1", "execute");
    const scope2 = makeScope(execRoot, "run-2", "execute");

    const store = openEvidenceStore(
      { executionId: "exec-001", rootDir: execRoot, manifestPath },
      [scope1.id, scope2.id],
    );

    // Before execution begins, planned scopes are persisted in manifest.json.
    const initial = readEvidenceCollection(execRoot);
    assert.equal(initial.collection.availability, "in-progress");
    assert.deepEqual(initial.collection.scopes, [
      { id: scope1.id, availability: "planned" },
      { id: scope2.id, availability: "planned" },
    ]);

    // Scope 1 succeeds and writes a native artifact and semantic outcome.
    store.beginScope(scope1);
    mkdirSync(scope1.directory.path, { recursive: true });
    const tracePath = join(scope1.directory.path, "playwright-trace.zip");
    writeFileSync(tracePath, "zip-bytes");
    const run1 = runIdentityOf({
      id: "run-1",
      test: "t1",
      journey: "j1",
      executor: "e1",
      inputMode: "default",
      checks: [],
    });
    assert.equal(
      store.persistOutcome(
        scope1,
        encodeLiveExecutionOutcome(scope1, run1, {
          kind: "completed",
          result: { kind: "completed", steps: [], summary: "ok" },
          artifacts: [],
        }),
      ).ok,
      true,
    );
    assert.equal(
      store.recordArtifacts(scope1, [
        {
          path: tracePath,
          contract: "playwright/trace",
          mediaType: "application/zip",
          producer: { name: "@playwright/test", version: "1.64.1" },
        },
      ]).ok,
      true,
    );
    store.completeScope(scope1);

    // Simulate persistence failure on scope 2 by placing a regular file where its directory should be.
    store.beginScope(scope2);
    mkdirSync(join(execRoot, "run-2"), { recursive: true });
    writeFileSync(scope2.directory.path, "not a directory");
    const run2 = runIdentityOf({
      id: "run-2",
      test: "t2",
      journey: "j2",
      executor: "e1",
      inputMode: "default",
      checks: [],
    });
    const failedPersist = store.persistOutcome(
      scope2,
      encodeLiveExecutionOutcome(scope2, run2, {
        kind: "completed",
        result: { kind: "completed", steps: [], summary: "ok" },
        artifacts: [],
      }),
    );
    assert.equal(failedPersist.ok, false);
    store.finalize();

    // Relocate the execution directory and verify scope 1's evidence remains intact while scope 2 is marked interrupted.
    const movedRoot = join(base, "moved-exec");
    renameSync(execRoot, movedRoot);
    const loaded = readEvidenceCollection(movedRoot);
    assert.equal(loaded.collection.availability, "interrupted");
    assert.deepEqual(loaded.collection.scopes, [
      { id: scope1.id, availability: "complete" },
      { id: scope2.id, availability: "interrupted" },
    ]);
    const scope1Entries = entriesByScope(loaded.collection, scope1.id);
    assert.equal(scope1Entries.length, 2);
    const outcomeEntry = scope1Entries.find(
      (entry) => entry.contract === LIVE_EXECUTION_OUTCOME_CONTRACT,
    )!;
    const decoded = readPersistedOutcome(loaded.rootDir, outcomeEntry);
    assert.equal(decoded.run.test, "t1");
    const traceEntry = scope1Entries.find(
      (entry) => entry.contract === "playwright/trace",
    )!;
    assert.equal(
      readFileSync(
        resolveEvidencePath(loaded.rootDir, traceEntry.path),
        "utf8",
      ),
      "zip-bytes",
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("loadSuite allocates execution scopes once before execution and rejects mismatched or reused scopes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "host-scopes-"));
  const suiteFile = join(dir, "mesh.yaml");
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
        select: urn:entry
        executor: web
        resolver: { use: test/resolver }
executors:
  web:
    use: test/executor
    inputMode: default
    client: { use: test/client }
`,
  );
  const modelContract = contract("test-model/v1");
  const platformContract = contract("test-platform/v1");
  const seenDirs: string[] = [];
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
          if (options?.artifacts?.path) seenDirs.push(options.artifacts.path);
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
      defaultStrategy: () => ({ derive: async () => ({ steps: [] }) }),
    },
    "test/client": {
      kind: "client",
      create: () => ({ urlOf: () => "http://localhost/" }),
    },
  };
  try {
    const suite = loadSuite(suiteFile, registry, {
      artifactsDir: join(dir, "runs"),
    });
    const run = suite.runs[0]!;
    const execScope = run.allocateScope("execute");
    assert.equal(execScope.suiteExecution, suite.executionId);
    assert.equal(execScope.runId, run.id);
    assert.equal(execScope.id, `${run.id}/execute`);

    // Wrong phase rejected fail-closed.
    await assert.rejects(
      run.materialise({ scope: execScope }),
      /has phase execute, expected materialise/,
    );

    // Pre-allocated scope is consumed once without creating a second scope directory.
    await run.execute({ scope: execScope });
    assert.deepEqual(seenDirs, [execScope.directory.path]);

    // Reusing the same scope fails closed.
    await assert.rejects(
      run.execute({ scope: execScope }),
      /already been executed/,
    );

    // Rejected verify still leaves its pre-allocated replay scope identifiable.
    const replayScope = run.allocateScope("replay");
    await assert.rejects(
      run.verify(
        {
          version: 4,
          entry: "urn:different-entry",
          inputMode: "default",
          opening: [],
          relationships: [],
        },
        { scope: replayScope },
      ),
      /Materialisation has a different entry/,
    );
    assert.equal(replayScope.id, `${run.id}/replay`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
