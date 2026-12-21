// What the Scenario resolver says it does not support, before anything is opened.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadModel, type Model, type Node } from "../src/model.ts";
import { scenarioResolver } from "../src/scenario.ts";

const model = loadModel(
  fileURLToPath(
    new URL("../../../apps/file-manager/model/model.yamlld", import.meta.url),
  ),
);
const urn = (name: string) => `urn:ux-app-patterns:file-manager:${name}`;
const scenario = urn("unselected-file-in-contents");
const step = model.nodes.get(urn("step-unselected-file")) as Node<"Step">;

const withNodes = (...nodes: readonly Node[]): Model => ({
  nodes: new Map([
    ...model.nodes,
    ...nodes.map((node) => [node.id, node] as const),
  ]),
});

test("resolves the file manager's Scenario", () => {
  assert.ok(scenarioResolver(model, scenario));
});

const unsupported = [
  [
    "several Steps",
    withNodes({ ...step, id: urn("next"), previous: step.id }),
    /2 Steps/,
  ],
  [
    "a nested Scenario",
    withNodes(
      { id: urn("inner"), type: "Scenario" },
      { ...step, subject: urn("inner") },
    ),
    /not a CompositeState/,
  ],
  [
    "a condition that cannot be observed",
    withNodes({ ...step, conditions: [urn("query-present")] }),
    /cannot be observed/,
  ],
  [
    "conditions about two collections",
    withNodes({
      ...step,
      conditions: [urn("unselected-file"), urn("selection-present")],
    }),
    /one collection/,
  ],
  [
    "a Step without conditions",
    withNodes({ ...step, conditions: [] }),
    /one collection/,
  ],
] as const;

for (const [what, changed, message] of unsupported)
  test(`refuses ${what}`, () => {
    assert.throws(() => scenarioResolver(changed, scenario), message);
  });
