// Which Scenarios can be resolved. Everything else is refused before a page is opened.
import assert from "node:assert/strict";
import test from "node:test";
import type { Model, Node } from "../src/model.ts";
import { scenarioResolver } from "../src/scenario.ts";

const step: Node<"Step"> = {
  id: "step",
  type: "Step",
  scenario: "scenario",
  subject: "page",
  conditions: ["unselected"],
};

const modelWith = (...steps: readonly Node<"Step">[]): Model => {
  const nodes: readonly Node[] = [
    { id: "scenario", type: "Scenario" },
    { id: "page", type: "CompositeState", subjourneys: [] },
    {
      id: "unselected",
      type: "ObservableCondition",
      locators: [],
      collection: "items",
    },
    {
      id: "expanded",
      type: "ObservableCondition",
      locators: [],
      collection: "folders",
    },
    { id: "page-visible", type: "ObservableCondition", locators: [] },
    { id: "restorable", type: "Condition" },
    ...steps,
  ];
  return { nodes: new Map(nodes.map((node) => [node.id, node])) };
};

test("a Scenario with one Step at the members of one collection can be resolved", () => {
  assert.ok(scenarioResolver(modelWith(step), "scenario"));
  assert.throws(
    () => scenarioResolver(modelWith(step), "missing"),
    /no Scenario missing/,
  );
});

test("a Scenario that cannot be resolved is unsupported, never approximated", () => {
  const second: Node<"Step"> = { ...step, id: "second", previous: step.id };
  const refused: readonly [Model, RegExp][] = [
    [modelWith(), /Unsupported: scenario has 0 Steps/],
    [modelWith(step, second), /Unsupported: scenario has 2 Steps/],
    [
      modelWith({ ...step, subject: "scenario" }),
      /Unsupported: step refers to another Scenario/,
    ],
    [
      modelWith({ ...step, conditions: ["restorable"] }),
      /Unsupported: restorable of step cannot be observed/,
    ],
    [
      modelWith({ ...step, conditions: ["unselected", "page-visible"] }),
      /Unsupported: page-visible of step does not scope to one collection/,
    ],
    [
      modelWith({ ...step, conditions: ["unselected", "expanded"] }),
      /Unsupported: the Conditions of step do not concern one collection/,
    ],
  ];
  for (const [model, reason] of refused)
    assert.throws(() => scenarioResolver(model, "scenario"), reason);
});
