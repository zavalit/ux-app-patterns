// What is refused before anything is opened, and normative UJG model projections.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import {
  classifyCondition,
  loadModel,
  type Model,
  type Node,
} from "../src/model.ts";
import { affordancesOf, alone } from "../src/observe.ts";

const modelOf = (...nodes: readonly object[]): Model => ({
  nodes: new Map((nodes as Node[]).map((node) => [node.id, node])),
});

test("ObservableCondition reads its normative collection directly", () => {
  const model = modelOf(
    {
      id: "urn:of-members",
      type: "ObservableCondition",
      collection: "urn:members",
      locators: ["urn:locator"],
    },
    {
      id: "urn:of-page",
      type: "ObservableCondition",
      locators: ["urn:locator"],
    },
  );
  assert.deepEqual(classifyCondition(model, "urn:of-members"), {
    kind: "observable",
    id: "urn:of-members",
    locators: ["urn:locator"],
    collection: "urn:members",
  });
  assert.deepEqual(classifyCondition(model, "urn:of-page"), {
    kind: "observable",
    id: "urn:of-page",
    locators: ["urn:locator"],
  });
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

test("affordancesOf preserves indistinguishable unnamed controls so ambiguity is never misreported as absence", async () => {
  const found = await affordancesOf(
    {
      model: modelOf(
        { id: "urn:surface", type: "Surface", graphNode: "urn:command" },
        {
          id: "urn:binding",
          type: "ObservationBinding",
          observeSurface: "urn:surface",
          locators: ["urn:locator"],
        },
        { id: "urn:locator", type: "AccessibleLocator", role: "button" },
      ),
      view: {
        async match() {
          return {
            kind: "matched",
            count: 2,
            items: [{ role: "button" }, { role: "button" }],
          };
        },
      },
    },
    "urn:command",
    alone,
  );
  assert.equal(found.length, 2);
  assert.equal(found[0]!.locators, undefined);
  assert.equal(found[1]!.locators, undefined);
});
