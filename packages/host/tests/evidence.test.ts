import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { contract } from "@ux-app-patterns/execution-model";
import {
  addEvidence,
  decodeManifest,
  decodePersistedOutcome,
  emptyCollection,
  EVIDENCE_MANIFEST_CONTRACT,
  finalizeCollection,
  LIVE_EXECUTION_OUTCOME_CONTRACT,
  loadSuite,
  readEvidenceCollection,
  transitionScope,
  type Registry,
} from "../src/index.ts";

test("EvidenceCollection is contract-agnostic, journey-agnostic, and fails closed on invalid manifests", () => {
  let collection = emptyCollection("exec-001", [
    "infra/db/acquire",
    "run-1/execute",
  ]);
  assert.equal(collection.availability, "in-progress");

  // Unseen infrastructure and native artifact contracts require zero collection changes.
  collection = transitionScope(collection, "infra/db/acquire", "complete");
  collection = addEvidence(collection, {
    scope: "infra/db/acquire",
    path: "infra/db/acquire/container.log",
    contract: "text/plain;charset=utf-8",
    mediaType: "text/plain",
    producer: { name: "docker-provider", version: "0.2.0" },
    availability: "complete",
  });
  collection = transitionScope(collection, "run-1/execute", "complete");
  collection = addEvidence(collection, {
    scope: "run-1/execute",
    path: "run-1/execute/network.har",
    contract: "har/v1.2",
    mediaType: "application/json",
    availability: "complete",
  });
  collection = finalizeCollection(collection);
  assert.equal(collection.availability, "complete");
  assert.deepEqual(
    decodeManifest(JSON.parse(JSON.stringify(collection))),
    collection,
  );

  // Incomplete planned scopes yield interrupted availability on finalization.
  const incomplete = finalizeCollection(
    emptyCollection("exec-002", ["run-1/execute", "run-2/execute"]),
  );
  assert.equal(incomplete.availability, "interrupted");

  // Fail-closed validation on undeclared scopes, path escapes, and wrong versions.
  assert.throws(
    () =>
      addEvidence(collection, {
        scope: "undeclared/scope",
        path: "undeclared/scope/file.json",
        contract: "example/v1",
        availability: "complete",
      }),
    /undeclared execution scope/,
  );
  for (const badPath of ["/abs.json", "../escape.json", "a\\b.json", ""]) {
    assert.throws(
      () =>
        addEvidence(collection, {
          scope: "run-1/execute",
          path: badPath,
          contract: "example/v1",
          availability: "complete",
        }),
      /portable POSIX relative path|segments/,
    );
  }
  assert.throws(
    () => decodeManifest({ ...collection, version: 2 }),
    /expected 1/,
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

test("decodePersistedOutcome validates against authoritative JSON Schemas and rejects tampering", () => {
  const valid = {
    contract: LIVE_EXECUTION_OUTCOME_CONTRACT,
    version: 1,
    suiteExecution: "exec-001",
    scope: "run-1/execute",
    run: {
      runId: "run-1",
      test: "t",
      journey: "j",
      executor: "web",
      inputMode: "default",
      checks: [],
    },
    session: {
      kind: "completed",
      outcome: {
        kind: "completed",
        steps: [
          {
            relationship: "urn:rel:1",
            performed: [{ kind: "activate" }],
            outcome: "entered",
            trace: "activate -> entered",
          },
        ],
        summary: "ok",
      },
    },
  };
  assert.deepEqual(decodePersistedOutcome(valid), valid);
  assert.throws(
    () => decodePersistedOutcome({ ...valid, version: 99 }),
    /expected 1/,
  );
  assert.throws(
    () => decodePersistedOutcome({ ...valid, contract: "unknown/v1" }),
    /Unsupported Mesh outcome contract/,
  );
  assert.throws(
    () => decodePersistedOutcome({ ...valid, unexpected: true }),
    /unexpected property/,
  );
});

test("mandatory evidence persistence failure rejects operational completion while preserving prior evidence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "host-persist-fail-"));
  const suiteFile = join(dir, "mesh.yaml");
  writeFileSync(
    suiteFile,
    `
kind: suite
model: { use: test/model }
tests:
  first:
    journeys:
      - id: j
        source: model.yamlld
        select: urn:entry
        executor: web
        resolver: { use: test/resolver }
  second:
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
        async withSession(_entry, work) {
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
    const [firstRun, secondRun] = suite.runs;
    assert.ok(firstRun && secondRun);

    // Block outcome persistence for the second run by placing a regular file where its scope directory belongs.
    mkdirSync(join(suite.rootDir, secondRun.id), { recursive: true });
    writeFileSync(join(suite.rootDir, secondRun.id, "execute"), "blocked");

    let secondSessionKind: string | undefined;
    await assert.rejects(
      suite.runExecution(suite.runs, ["execute"], async () => {
        const s1 = await firstRun.execute();
        assert.equal(s1.kind, "completed");
        const s2 = await secondRun.execute();
        secondSessionKind = s2.kind;
      }),
      /Evidence persistence failed/,
    );

    // Semantic outcome of second run was preserved in-flight, prior run's evidence survived,
    // and the collection honestly reports interrupted availability.
    assert.equal(secondSessionKind, "completed");
    const loaded = readEvidenceCollection(suite.rootDir);
    assert.equal(loaded.collection.availability, "interrupted");
    assert.deepEqual(loaded.collection.scopes, [
      { id: `${firstRun.id}/execute`, availability: "complete" },
      { id: `${secondRun.id}/execute`, availability: "interrupted" },
    ]);
    assert.equal(loaded.collection.entries.length, 1);
    assert.equal(loaded.collection.entries[0]?.scope, `${firstRun.id}/execute`);

    // Standalone execution outside runExecution also rejects when mandatory persistence fails.
    const standalone = loadSuite(suiteFile, registry, {
      artifactsDir: join(dir, "standalone"),
    });
    const [onlyRun] = standalone.runs;
    mkdirSync(join(standalone.rootDir, onlyRun!.id), { recursive: true });
    writeFileSync(join(standalone.rootDir, onlyRun!.id, "execute"), "blocked");
    await assert.rejects(onlyRun!.execute(), /Evidence persistence failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
