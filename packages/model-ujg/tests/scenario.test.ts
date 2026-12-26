// Which Scenarios can be resolved. Everything else is refused before a page is opened.
import assert from "node:assert/strict";
import test from "node:test";
import {
  applyStructural,
  openStructural,
  permittedIn,
  unresolvedOf,
  type Offer,
} from "../src/frame.ts";
import { nodeOf, type Model, type Node } from "../src/model.ts";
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
  const second: Node<"Step"> = { ...step, id: "second" };
  const loop: Node<"Step"> = { ...step, id: "loop", previous: "loop" };
  const refused: readonly [Model, RegExp][] = [
    [modelWith(), /scenario has 0 Steps/],
    [modelWith(step, second), /scenario has no single order: step, second/],
    [modelWith(step, loop), /has 2 Steps, and 1 of them form its sequence/],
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

/** A page, a panel beside it, and a dialog that the page invokes. Each is a CompositeState with one State. */
const appWith = (
  steps: readonly (readonly [subject: string, ...conditions: string[]])[],
  ...more: readonly Node[]
): Model => {
  const composite = (id: string, ...toEntryTransitions: string[]): Node[] => [
    { id, type: "CompositeState", subjourneys: [`${id}-inside`] },
    {
      id: `${id}-inside`,
      type: "Journey",
      entries: [`${id}-in`],
      defaultEntry: `${id}-in`,
      states: [`${id}-state`],
    },
    { id: `${id}-in`, type: "JourneyEntry", state: `${id}-state` },
    { id: `${id}-state`, type: "State", toEntryTransitions },
  ];
  const nodes: readonly Node[] = [
    {
      id: "app",
      type: "Journey",
      entries: ["app-in"],
      defaultEntry: "app-in",
      states: ["page", "panel"],
      transitions: ["show", ...more.map(({ id }) => id)],
    },
    { id: "app-in", type: "JourneyEntry", state: "page" },
    ...composite("page", "ask"),
    ...composite("panel"),
    ...composite("dialog", "confirm"),
    { id: "show", type: "Transition", from: "page", to: "panel" },
    { id: "ask", type: "InvokingTransition", toEntry: "dialog-in-app" },
    {
      id: "dialog-journey",
      type: "Journey",
      entries: ["dialog-in-app"],
      defaultEntry: "dialog-in-app",
      states: ["dialog"],
      transitions: ["cancel"],
    },
    { id: "dialog-in-app", type: "JourneyEntry", state: "dialog" },
    { id: "cancel", type: "Transition", from: "dialog", to: "cancelled" },
    { id: "cancelled", type: "JourneyExit" },
    {
      id: "confirm",
      type: "OutgoingTransition",
      toEntry: "app-in",
      condition: "allowed",
    },
    { id: "allowed", type: "Condition" },
    { id: "scenario", type: "Scenario" },
    ...steps.map(([subject, ...conditions], at): Node => ({
      id: `step-${at}`,
      type: "Step",
      scenario: "scenario",
      subject,
      conditions,
      ...(at && { previous: `step-${at - 1}` }),
    })),
    ...more,
  ];
  return { nodes: new Map(nodes.map((node) => [node.id, node])) };
};

/** The transitions that the resolver takes, by the Graph alone. `offered` stands for the page. */
async function pathOf(
  model: Model,
  offered: (offers: readonly Offer[]) => readonly Offer[] = (offers) => offers,
  journey = "app",
): Promise<readonly string[]> {
  const unused = () => Promise.reject(new Error("unused"));
  const resolver = scenarioResolver(model, "scenario");
  const path: string[] = [];
  let [frame] = openStructural(model, journey);
  for (;;) {
    const intent = await resolver.select({
      frame: frame!,
      permitted: permittedIn(model, frame!),
      unresolved: unresolvedOf(frame!),
      members: unused,
      describe: unused,
      evaluate: unused,
      offered: (offers) => Promise.resolve(offered(offers)),
    });
    if (intent.kind !== "take") return path;
    path.push([intent.relationship.id, ...(intent.assuming ?? [])].join("+"));
    const applied = applyStructural(model, frame!, intent);
    assert.equal(applied.kind, "applied");
    if (applied.kind === "applied") [frame] = applied.frames;
  }
}

test("the Graph gives the way from Step to Step, and a suspended subject is not experienced", async () => {
  assert.deepEqual(await pathOf(appWith([["page"], ["panel"]])), ["show"]);
  assert.deepEqual(await pathOf(appWith([["page"], ["dialog"], ["page"]])), [
    "ask",
    "cancel",
  ]);
});

test("a guarded transition is a way only from a Step that declares its Condition", async () => {
  // Cancelling and confirming both lead back to the page, so declaring the Condition leaves two ways.
  await assert.rejects(
    pathOf(appWith([["page"], ["dialog", "allowed"], ["page"]])),
    /2 ways lead from step-1 to step-2, exactly one is required: .*(cancel.*confirm|confirm.*cancel)/,
  );
  const guarded: Node = {
    id: "jump",
    type: "Transition",
    from: "panel",
    to: "page",
    condition: "allowed",
  };
  await assert.rejects(
    pathOf(appWith([["page"], ["panel"], ["page"]], guarded)),
    /0 ways lead from step-1 to step-2/,
  );
  assert.deepEqual(
    await pathOf(appWith([["page"], ["panel", "allowed"], ["page"]], guarded)),
    ["show", "jump+allowed"],
  );
  // Nothing vouches for a Condition that is neither observed nor assumed by the transition taken.
  await assert.rejects(
    pathOf(appWith([["page", "allowed"], ["panel"]])),
    /allowed of step-0 cannot be observed/,
  );
});

test("a Condition that no transition assumes is refused, even if the next Step needs no transition", async () => {
  const model = appWith([
    ["page", "allowed"],
    ["page", "marked"],
  ]);
  const nodes = new Map(model.nodes);
  const replace = (node: Node) => nodes.set(node.id, node);
  // The page opens at its rows, and none of them is established yet.
  replace({ id: "rows", type: "StateCollection", memberState: ["page-state"] });
  replace({ id: "page-in", type: "JourneyEntry", state: "rows" });
  replace({
    id: "marked",
    type: "ObservableCondition",
    collection: "rows",
    locators: [],
  });
  await assert.rejects(
    pathOf({ nodes }),
    /allowed of step-0 cannot be observed/,
  );
});

test("a way into a collection counts, by a member State or by the empty State", async () => {
  for (const states of [
    { memberState: ["page"] },
    { memberState: ["panel"], emptyState: "page" },
  ]) {
    const model = appWith([["page"], ["dialog", "allowed"], ["page"]]);
    const nodes = new Map(model.nodes);
    const replace = (node: Node) => nodes.set(node.id, node);
    replace({ id: "pages", type: "StateCollection", ...states });
    replace({ id: "app-pages", type: "JourneyEntry", state: "pages" });
    replace({
      ...nodeOf(model, "app", "Journey"),
      entries: ["app-in", "app-pages"],
    });
    replace({
      ...nodeOf(model, "confirm", "OutgoingTransition"),
      toEntry: "app-pages",
    });
    // Confirming leads to the page too, so cancelling must not be taken for the only way.
    await assert.rejects(
      pathOf({ nodes }),
      /2 ways lead from step-1 to step-2/,
    );
  }
});

test("a way starts where the Step before is experienced, not elsewhere on the page", async () => {
  const model = appWith([["page"], ["dialog"], ["page"]]);
  const nodes = new Map(model.nodes);
  const replace = (node: Node) => nodes.set(node.id, node);
  // Beside the page there is a menu that leads to it as well. The dialog leaves it current.
  replace({ id: "both", type: "CompositeState", subjourneys: ["app", "menu"] });
  replace({
    id: "root",
    type: "Journey",
    entries: ["root-in"],
    defaultEntry: "root-in",
    states: ["both"],
  });
  replace({ id: "root-in", type: "JourneyEntry", state: "both" });
  replace({
    id: "menu",
    type: "Journey",
    entries: ["menu-in"],
    defaultEntry: "menu-in",
    states: ["menu-state"],
  });
  replace({ id: "menu-in", type: "JourneyEntry", state: "menu-state" });
  replace({
    id: "menu-state",
    type: "State",
    toEntryTransitions: ["open-page"],
  });
  replace({
    id: "open-page",
    type: "CompositionTransition",
    toEntry: "app-in",
  });
  assert.deepEqual(await pathOf({ nodes }, undefined, "root"), [
    "ask",
    "cancel",
  ]);
});

test("several ways are refused, unless the page offers only one of them", async () => {
  const model = appWith([["page"], ["panel"]], {
    id: "reveal",
    type: "Transition",
    from: "page",
    to: "panel",
  });
  await assert.rejects(pathOf(model), /2 ways lead .*: show, reveal/);
  assert.deepEqual(
    await pathOf(model, (offers) =>
      offers.filter(({ relationship }) => relationship.id === "reveal"),
    ),
    ["reveal"],
  );
});

test("a Step that nothing tells apart from the one before is refused", async () => {
  await assert.rejects(
    pathOf(appWith([["page"], ["page"]])),
    /step-1 already holds where step-0 is experienced/,
  );
  await assert.rejects(
    pathOf(appWith([["panel"]])),
    /step-0 is not experienced where the Journey opens/,
  );
});
