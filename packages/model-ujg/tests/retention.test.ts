// What a CompositionTransition keeps when its target is current already.
//
//   app: shell ─┬─ left: a ── go ──> entry-right
//               └─ right: b (or c, from its other entry) ── ask ──> dialog: question
import assert from "node:assert/strict";
import test from "node:test";
import type {
  InteractionStrategy,
  Session,
  View,
} from "@ux-app-patterns/execution-model";
import {
  applyStructural,
  openStructural,
  permittedIn,
  staysOf,
  type Frame,
} from "../src/frame.ts";
import type { Model, Node } from "../src/model.ts";
import { realize } from "../src/realize.ts";

const journey = (
  id: string,
  state: string,
  rest: Partial<Node<"Journey">> = {},
): readonly Node[] => [
  {
    id,
    type: "Journey",
    entries: [`entry-${id}`],
    defaultEntry: `entry-${id}`,
    states: [state],
    ...rest,
  },
  { id: `entry-${id}`, type: "JourneyEntry", state },
];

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
  ...journey("app", "shell"),
  { id: "shell", type: "CompositeState", subjourneys: ["left", "right"] },
  ...journey("left", "a"),
  { id: "a", type: "State", toEntryTransitions: ["go", "go-elsewhere"] },
  {
    id: "go",
    type: "CompositionTransition",
    toEntry: "entry-right",
    command: "command",
  },
  {
    id: "go-elsewhere",
    type: "CompositionTransition",
    toEntry: "entry-c",
    command: "command",
  },
  { id: "command", type: "Command" },
  ...journey("right", "b", {
    entries: ["entry-right", "entry-c"],
    states: ["b", "c"],
  }),
  { id: "entry-c", type: "JourneyEntry", state: "c" },
  { id: "b", type: "State", toEntryTransitions: ["ask"] },
  { id: "c", type: "State" },
  { id: "ask", type: "InvokingTransition", toEntry: "entry-dialog" },
  ...journey("dialog", "question"),
  { id: "question", type: "State" },
  ...["shell", "a", "b", "c", "command"].flatMap(shown),
];
const model: Model = { nodes: new Map(nodes.map((node) => [node.id, node])) };

const offer = (frame: Frame, id: string) => {
  const found = permittedIn(model, frame).find(
    ({ relationship }) => relationship.id === id,
  );
  assert.ok(found, `${id} is not permitted`);
  return found;
};

function structurally(frame: Frame, id: string): Frame {
  const applied = applyStructural(model, frame, offer(frame, id));
  assert.equal(applied.kind, "applied");
  assert.equal(applied.frames.length, 1);
  return applied.frames[0]!;
}

const opened = () => {
  const [frame] = openStructural(model, "app");
  assert.ok(frame);
  return frame;
};
const idAt = (frame: Frame, vertex: string) =>
  staysOf(frame).find((stay) => stay.vertex === vertex)?.id;

/** An interface that shows each State and the command exactly once. */
const view: View = {
  match: async () => ({
    kind: "matched",
    count: 1,
    items: [{ role: "region" }],
  }),
};
const session: Session = {
  inputMode: "default",
  timeoutMs: 0,
  read: (work) => work(view),
  perform: async () => ({ kind: "succeeded", performed: [] }),
};
const strategy: InteractionStrategy = {
  derive: async (_platform, target) => ({
    steps: [{ kind: "activate", target: target.locators }],
  }),
};

test("a sibling State that is current already is retained when it is realized", async () => {
  const frame = opened();
  const { successor, step } = await realize(
    { model, session, strategy },
    frame,
    {
      kind: "take",
      ...offer(frame, "go"),
    },
  );
  assert.equal(step.outcome, "retained");
  assert.deepEqual(step.entered, []);
  assert.equal(successor, frame);
});

test("another State of the sibling is entered when it is realized", async () => {
  const frame = opened();
  const { successor, step } = await realize(
    { model, session, strategy },
    frame,
    {
      kind: "take",
      ...offer(frame, "go-elsewhere"),
    },
  );
  assert.equal(step.outcome, "entered");
  assert.equal(idAt(successor, "b"), undefined);
  assert.ok(idAt(successor, "c"));
  assert.equal(idAt(successor, "a"), idAt(frame, "a"));
});

test("the Graph alone retains the same State, with the invocation that is open inside it", () => {
  const asking = structurally(opened(), "ask");
  assert.ok(idAt(asking, "question"));
  assert.equal(structurally(asking, "go"), asking);

  const elsewhere = structurally(asking, "go-elsewhere");
  assert.ok(idAt(elsewhere, "c"));
  assert.equal(idAt(elsewhere, "question"), undefined);
});
