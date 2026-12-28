// What a transition enters, and what has to hold on arrival.
import assert from "node:assert/strict";
import test from "node:test";
import type {
  InteractionIntent,
  InteractionStrategy,
  Session,
  View,
} from "@ux-app-patterns/execution-model";
import { openStructural, permittedIn } from "../src/frame.ts";
import { inputsOf, type Model, type Node } from "../src/model.ts";
import { realize, type Experience, type Take } from "../src/realize.ts";

const shown = (id: string): readonly Node[] => [
  { id: `surface-${id}`, type: "Surface", graphNode: id },
  {
    id: `binding-${id}`,
    type: "ObservationBinding",
    observeSurface: `surface-${id}`,
    locators: [`locator-${id}`],
  },
  { id: `locator-${id}`, type: "AccessibleLocator", role: "region" },
];

const nodes: readonly Node[] = [
  {
    id: "app",
    type: "Journey",
    entries: ["entry"],
    defaultEntry: "entry",
    states: ["form", "result"],
    transitions: ["search", "finish"],
  },
  { id: "entry", type: "JourneyEntry", state: "form" },
  { id: "form", type: "State" },
  { id: "result", type: "State" },
  {
    id: "search",
    type: "Transition",
    from: "form",
    to: "result",
    command: "command",
  },
  { id: "finish", type: "ApplicationTransition", from: "form", to: "result" },
  { id: "command", type: "Command" },
  {
    id: "found",
    type: "ObservableCondition",
    locators: ["locator-found"],
  },
  { id: "locator-found", type: "AccessibleLocator", role: "status" },
  { id: "term", type: "MessageMeta", defaultLocale: "en" },
  {
    id: "term-en",
    type: "Message",
    messageMeta: "term",
    locale: "en",
    messageValue: "Report",
  },
  ...["form", "result", "command"].flatMap(shown),
];
const model: Model = { nodes: new Map(nodes.map((node) => [node.id, node])) };

/** Everything is shown exactly once, except the status when nothing is `found`. */
function pageWith({ found = true } = {}) {
  const entered: InteractionIntent[] = [];
  const view: View = {
    match: async (query) =>
      !found && JSON.stringify(query).includes('"status"')
        ? { kind: "matched", count: 0, items: [] }
        : { kind: "matched", count: 1, items: [{ role: "region" }] },
  };
  const session: Session = {
    inputMode: "default",
    timeoutMs: 0,
    read: (work) => work(view),
    perform: async () => ({ kind: "succeeded", performed: [] }),
  };
  const strategy: InteractionStrategy = {
    derive: async (_platform, target, intent) => {
      entered.push(intent);
      return { steps: [{ kind: intent.kind, target: target.locators }] };
    },
  };
  return { session, strategy, entered };
}

function search(
  experience: Omit<Experience, "model">,
  more: Pick<Take, "value" | "expected"> = {},
) {
  const [frame] = openStructural(model, "app");
  const offer = permittedIn(model, frame!).find(
    ({ relationship }) => relationship.id === "search",
  );
  return realize({ model, ...experience }, frame!, {
    kind: "take",
    ...offer!,
    ...more,
  });
}

test("a value that the client binds is entered, and without one the command is activated", async () => {
  const inputs = inputsOf(model, { search: { resource: "term" } });
  const bound = pageWith();
  await search({ session: bound.session, strategy: bound.strategy, inputs });
  assert.deepEqual(bound.entered, [{ kind: "mutate", value: "Report" }]);

  const unbound = pageWith();
  await search({ session: unbound.session, strategy: unbound.strategy });
  assert.deepEqual(unbound.entered, [{ kind: "activate" }]);
});

test("an empty text is a value", async () => {
  const { session, strategy, entered } = pageWith();
  await search({
    session,
    strategy,
    inputs: inputsOf(model, { search: "" }),
  });
  assert.deepEqual(entered, [{ kind: "mutate", value: "" }]);
});

test("a resolver and the client must not say different values", async () => {
  const inputs = inputsOf(model, { search: "Report" });
  const conflicting = pageWith();
  await assert.rejects(
    search(
      { session: conflicting.session, strategy: conflicting.strategy, inputs },
      { value: "Notes" },
    ),
    /search has two values: the resolver says "Notes", the client "Report"/,
  );
  assert.deepEqual(conflicting.entered, []);

  for (const experience of [{ inputs }, {}]) {
    const { session, strategy, entered } = pageWith();
    await search({ session, strategy, ...experience }, { value: "Report" });
    assert.deepEqual(entered, [{ kind: "mutate", value: "Report" }]);
  }
});

test("a value that cannot be entered is refused before a session is opened", () => {
  assert.throws(() => inputsOf(model, { missing: "x" }), /missing/);
  assert.throws(
    () => inputsOf(model, { finish: "x" }),
    /finish has no Command, so nothing can be entered/,
  );
  assert.throws(
    () => inputsOf(model, { search: { resource: "result" } }),
    /Unsupported: the value of search is result, which is no MessageMeta/,
  );
});

test("what is expected on arrival has to hold there, and is recorded for the replay", async () => {
  const expected = { subject: "result", conditions: ["found"] };
  const missing = pageWith({ found: false });
  await assert.rejects(
    search(
      { session: missing.session, strategy: missing.strategy },
      { expected },
    ),
    /search was not realized: .*found does not hold/,
  );

  const { session, strategy } = pageWith();
  const { step } = await search(
    { session, strategy, materialising: true },
    { expected },
  );
  assert.deepEqual(step.conditions, [{ id: "found", standing: "observed" }]);
  assert.match(JSON.stringify(step.materialisation?.after), /"role":"status"/);
});
