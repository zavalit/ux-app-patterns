// What is refused before anything is opened.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { registry } from "../fixtures/registry.ts";
import { keyboard, pointer, tap, type Ref } from "../src/executor.ts";
import { derivedFor } from "../src/interact.ts";
import { loadModel, type Node } from "../src/model.ts";
import { scenarioResolver } from "../src/scenario.ts";
import { loadSuite } from "../src/suite.ts";
import { fileManager, files, pathOf } from "./support.ts";

const suite = readFileSync(pathOf("../../../mesh.yaml"), "utf8").replaceAll(
  "./apps",
  pathOf("../../../apps"),
);

function load(text: string) {
  const directory = mkdtempSync(join(tmpdir(), "model-ujg-"));
  try {
    const file = join(directory, "mesh.yaml");
    writeFileSync(file, text);
    return loadSuite(file, registry);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

test("a suite names its components, and a wrong name or setting is an error", () => {
  assert.equal(load(suite).length, 12);
  const wrong = (from: string, to: string) => () =>
    load(suite.replace(from, to));
  assert.throws(wrong("demo/rearrange", "demo/none"), /no resolver none/);
  assert.throws(wrong("executor: web", "executer: web"), /executor/);
  assert.throws(wrong("kind: suite", "kind: suite\nsteps: []"), /suite.steps/);
  assert.throws(wrong("unselected-file-in-contents", "x"), /no Scenario/);
});

test("a Scenario that cannot be resolved is unsupported, never approximated", () => {
  const scenario = `${files}unselected-file-in-contents`;
  const step = fileManager.nodes.get(`${files}step-unselected-file`);
  const withStep = (change: object) => {
    const changed = { ...step, ...change } as Node;
    return { nodes: new Map([...fileManager.nodes, [changed.id, changed]]) };
  };
  for (const change of [
    { id: "urn:second", previous: step!.id },
    { subject: scenario },
    { conditions: [`${files}restore-available`] },
    { conditions: [`${files}unselected-file`, `${files}selection-present`] },
  ])
    assert.throws(
      () => scenarioResolver(withStep(change), scenario),
      /Unsupported/,
    );
});

test("authored canonical and fallback materialisations are explicitly deferred", () => {
  const directory = mkdtempSync(join(tmpdir(), "model-ujg-"));
  try {
    const file = join(directory, "model.yamlld");
    for (const type of [
      "TransitionMaterialization",
      "FallbackTransitionMaterialization",
    ]) {
      writeFileSync(
        file,
        JSON.stringify({
          "@context": [
            "https://ujg.specs.openuji.org/ed/ns/core.context.jsonld",
            "https://ujg.specs.openuji.org/ed/ns/operability.context.jsonld",
          ],
          nodes: [{ id: "urn:materialisation", type }],
        }),
      );
      assert.throws(() => loadModel(file), /authored Operability is deferred/);
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("pointer generation is not substituted for an unsupported modality", () => {
  const aim = { ref: "one" as Ref };
  const relationship = { type: "Transition" } as const;
  assert.deepEqual(derivedFor(pointer, aim, relationship, undefined), [
    { kind: "pointAt", aim },
    { kind: "activate", aim },
  ]);
  assert.deepEqual(derivedFor(keyboard, aim, relationship, "query"), [
    { kind: "focusMove", aim },
    { kind: "mutate", aim, value: "query" },
  ]);
  assert.deepEqual(derivedFor(tap, aim, relationship, "query"), [
    { kind: "tap", aim },
    { kind: "mutate", aim, value: "query" },
  ]);
  assert.deepEqual(derivedFor(tap, aim, relationship, undefined), [
    { kind: "tap", aim },
  ]);
  assert.throws(
    () => derivedFor(tap, aim, { type: "AdjacentTransition" }, undefined),
    /touch adjacency/,
  );
  assert.throws(
    () => derivedFor("urn:other-modality", aim, relationship, undefined),
    /no generated materialisation/,
  );
});

test("the pinned vocabulary no longer accepts SurfaceInstanceResolver", () => {
  const directory = mkdtempSync(join(tmpdir(), "model-ujg-"));
  try {
    const file = join(directory, "model.yamlld");
    writeFileSync(
      file,
      JSON.stringify({
        "@context": [
          "https://ujg.specs.openuji.org/ed/ns/core.context.jsonld",
          "https://ujg.specs.openuji.org/ed/ns/observability.context.jsonld",
        ],
        nodes: [{ id: "urn:resolver", type: "SurfaceInstanceResolver" }],
      }),
    );
    assert.throws(() => loadModel(file), /obsolete SurfaceInstanceResolver/);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
