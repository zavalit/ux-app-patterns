// What is refused before anything is opened, and normative UJG model projections.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  classifyCondition,
  exitTransitionsOf,
  invokingTransitionsOf,
  journeyOfEntry,
  loadModel,
  topologyOf,
  type Node,
} from "../src/model.ts";
import { affordancesOf, alone } from "../src/observe.ts";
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
    return {
      ...fileManager,
      nodes: new Map([...fileManager.nodes, [changed.id, changed]]),
    };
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

test("ObservableCondition reads its normative collection directly", () => {
  assert.deepEqual(classifyCondition(fileManager, `${files}selected-file`), {
    kind: "observable",
    id: `${files}selected-file`,
    locators: [`${files}locator-selected-file`],
    collection: `${files}folder-contents`,
  });
  assert.deepEqual(classifyCondition(fileManager, `${files}unselected-file`), {
    kind: "observable",
    id: `${files}unselected-file`,
    locators: [`${files}locator-cmd-select-file`],
    collection: `${files}folder-contents`,
  });
  assert.deepEqual(
    classifyCondition(fileManager, `${files}selection-present`),
    {
      kind: "observable",
      id: `${files}selection-present`,
      locators: [`${files}locator-selection-present`],
    },
  );
});

test("topology helpers expose InvokingTransitions and invoked exit transitions", () => {
  const invocations = invokingTransitionsOf(fileManager, `${files}drive`);
  const ids = invocations.map((edge) => edge.id);
  assert.ok(ids.includes(`${files}move-selected`));
  assert.ok(ids.includes(`${files}invoke-folder-chooser`));
  assert.ok(ids.includes(`${files}invoke-details`));

  const move = invocations.find((edge) => edge.id === `${files}move-selected`)!;
  const topology = topologyOf(move);
  assert.equal(topology.kind, "invoke");
  assert.ok(topology.toEntry);
  const invokedJourney = journeyOfEntry(fileManager, topology.toEntry);
  const exits = exitTransitionsOf(fileManager, invokedJourney).map(
    (edge) => edge.id,
  );
  assert.ok(exits.includes(`${files}cancel-move`));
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
      model: fileManager,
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
    `${files}cmd-open-folder`,
    alone,
  );
  assert.equal(found.length, 2);
  assert.equal(found[0]!.locators, undefined);
  assert.equal(found[1]!.locators, undefined);
});
