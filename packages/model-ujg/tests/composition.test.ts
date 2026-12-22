// What is refused before anything is opened.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  keyboard,
  pointer,
  tap,
  type Ref,
} from "@ux-app-patterns/execution-model";
import { derivedFor } from "../src/interact.ts";
import { loadModel, type Node } from "../src/model.ts";
import { scenarioResolver } from "../src/scenario.ts";

const files = "urn:ux-app-patterns:file-manager:";
const fileManager = loadModel(
  fileURLToPath(
    new URL("../../../apps/file-manager/model/model.yamlld", import.meta.url),
  ),
);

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
  assert.deepEqual(derivedFor(pointer, aim, { kind: "activate" }), [
    { kind: "pointAt", aim },
    { kind: "activate", aim },
  ]);
  assert.deepEqual(
    derivedFor(keyboard, aim, { kind: "mutate", value: "query" }),
    [
      { kind: "focusMove", aim },
      { kind: "mutate", aim, value: "query" },
    ],
  );
  assert.deepEqual(derivedFor(tap, aim, { kind: "mutate", value: "query" }), [
    { kind: "tap", aim },
    { kind: "mutate", aim, value: "query" },
  ]);
  assert.deepEqual(derivedFor(tap, aim, { kind: "activate" }), [
    { kind: "tap", aim },
  ]);
  assert.throws(
    () => derivedFor(tap, aim, { kind: "reach" }),
    /touch adjacency/,
  );
  assert.throws(
    () => derivedFor("urn:other-modality", aim, { kind: "activate" }),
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
