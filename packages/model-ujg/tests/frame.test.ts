// How a relationship changes the current Frame, on a small Graph:
//
//   app: shell ─┬─ browse: page ─┬─ controls: filters
//               │                └─ contents: results ─┬─ sorting: sort-bar
//               │                                      └─ rows: items { item }
//               └─ navigation: links
//
// `item` invokes the Journeys `details` and `move`.
import assert from "node:assert/strict";
import test from "node:test";
import type { Locator } from "@ux-app-patterns/execution-model";
import {
  isStay,
  permittedIn,
  route,
  splice,
  staysOf,
  unresolvedOf,
  type Edit,
  type Frame,
  type Member,
  type Occurrence,
} from "../src/frame.ts";
import {
  exitTransitionsOf,
  invokingTransitionsOf,
  journeyOfEntry,
  topologyOf,
  type Model,
  type Node,
} from "../src/model.ts";

/** A Journey `id` whose only entry, `entry-<id>`, leads to `state`. */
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

const nodes: readonly Node[] = [
  ...journey("app", "shell", { transitions: ["leave"] }),
  {
    id: "shell",
    type: "CompositeState",
    subjourneys: ["browse", "navigation"],
  },
  { id: "leave", type: "Transition", from: "shell", to: "shell" },

  ...journey("browse", "page"),
  { id: "page", type: "CompositeState", subjourneys: ["controls", "contents"] },
  ...journey("navigation", "links"),
  { id: "links", type: "State", toEntryTransitions: ["open-page"] },
  { id: "open-page", type: "CompositionTransition", toEntry: "entry-browse" },

  ...journey("controls", "filters"),
  { id: "filters", type: "State", toEntryTransitions: ["search"] },
  { id: "search", type: "CompositionTransition", toEntry: "entry-pending" },

  ...journey("contents", "results", {
    entries: ["entry-contents", "entry-pending"],
    states: ["results", "pending"],
  }),
  { id: "entry-pending", type: "JourneyEntry", state: "pending" },
  { id: "pending", type: "State" },
  { id: "results", type: "CompositeState", subjourneys: ["sorting", "rows"] },
  ...journey("sorting", "sort-bar"),
  { id: "sort-bar", type: "State", toEntryTransitions: ["sort"] },
  { id: "sort", type: "CompositionTransition", toEntry: "entry-rows" },

  ...journey("rows", "items", { transitions: ["select"] }),
  {
    id: "items",
    type: "StateCollection",
    memberState: ["item"],
    memberTransitions: ["neighbour"],
  },
  { id: "select", type: "Transition", from: "item", to: "item" },
  { id: "neighbour", type: "AdjacentTransition", from: "items", to: "items" },
  {
    id: "item",
    type: "State",
    toEntryTransitions: ["show-details", "offer-move"],
  },

  { id: "show-details", type: "InvokingTransition", toEntry: "entry-details" },
  ...journey("details", "detail-view", { transitions: ["close"] }),
  { id: "detail-view", type: "State" },
  { id: "close", type: "Transition", from: "detail-view", to: "closed" },
  { id: "closed", type: "JourneyExit" },

  { id: "offer-move", type: "InvokingTransition", toEntry: "entry-move" },
  ...journey("move", "destination", { transitions: ["cancel-move"] }),
  { id: "destination", type: "State", toEntryTransitions: ["commit-move"] },
  { id: "cancel-move", type: "Transition", from: "destination", to: "kept" },
  { id: "kept", type: "JourneyExit" },
  { id: "commit-move", type: "OutgoingTransition", toEntry: "entry-browse" },
];
const model: Model = { nodes: new Map(nodes.map((node) => [node.id, node])) };

function opened(waiting = false, member?: Member): Frame {
  const stay = (
    id: string,
    journey: string,
    vertex: string,
    parent?: string,
  ): Occurrence => ({
    kind: "stay",
    id,
    slot: `slot-${id}`,
    journey,
    vertex,
    parent,
  });
  const row: Occurrence = {
    id: "o-row",
    slot: "slot-o-row",
    journey: "rows",
    parent: "o-results",
    ...(waiting
      ? { kind: "unresolved", entry: "entry-rows", collection: "items" }
      : { kind: "stay", vertex: "item", ...(member ? { member } : {}) }),
  };
  return {
    next: 1,
    items: [
      stay("o-shell", "app", "shell"),
      stay("o-page", "browse", "page", "o-shell"),
      stay("o-filters", "controls", "filters", "o-page"),
      stay("o-results", "contents", "results", "o-page"),
      stay("o-sort-bar", "sorting", "sort-bar", "o-results"),
      row,
      stay("o-links", "navigation", "links", "o-shell"),
    ],
  };
}

const at = (frame: Frame, id: string) =>
  frame.items.find((item) => item.id === id);
const occurrenceOfJourney = (frame: Frame, journey: string) =>
  frame.items.find((item) => item.journey === journey);

function offer(frame: Frame, id: string, direction?: "forward" | "backward") {
  const found = permittedIn(model, frame).find(
    (item) => item.relationship.id === id && item.direction === direction,
  );
  assert.ok(found, `${id} is not permitted`);
  return found;
}

/** Enters `vertex` where `edit` leads, without its subjourneys. */
function apply(frame: Frame, edit: Edit, vertex: string): Frame {
  const { journey, parent, invocation, invokedBy, slot } = edit.into;
  const item: Occurrence = {
    kind: "stay",
    journey,
    parent,
    invocation,
    invokedBy,
    slot: slot ?? `slot-new-${frame.next}`,
    vertex,
    id: `new-${frame.next}`,
  };
  return splice(frame, edit.remove, [item], frame.next + 1);
}

test("composition targets its sibling slot and leaves retention to recognition", () => {
  const frame = opened();
  const edit = route(model, frame, offer(frame, "sort"));
  assert.equal(edit.kind, "enter");
  assert.equal(edit.remove?.id, "o-row");
  assert.equal(edit.into.slot, "slot-o-row");
  assert.equal(edit.retain, true);
  const changed = apply(frame, edit, "item");
  assert.notEqual(occurrenceOfJourney(changed, "rows")?.id, "o-row");
  assert.equal(at(changed, "o-sort-bar"), at(frame, "o-sort-bar"));
});

test("an unresolved entry is no State and does not block a sibling movement", () => {
  const frame = opened(true);
  assert.ok(!staysOf(frame).some((item) => item.id === "o-row"));
  const edit = route(model, frame, offer(frame, "search"));
  assert.equal(edit.kind, "enter");
  const changed = apply(frame, edit, "pending");
  assert.equal(unresolvedOf(changed).length, 0);
  assert.ok(
    changed.items.some((item) => isStay(item) && item.vertex === "pending"),
  );
});

test("an invocation suspends source and ancestors and returning records origin and keeps the exact source", () => {
  const frame = opened();
  const invokedBy = {
    invocation: "show-details",
    source: "o-row",
    stepIndex: 3,
  };
  const edit = route(model, frame, offer(frame, "show-details"), 3);
  assert.equal(edit.kind, "enter");
  assert.deepEqual(edit.into.invokedBy, invokedBy);

  offer(frame, "select");
  offer(frame, "leave");
  const invoked = apply(frame, edit, "detail-view");
  const permitted = permittedIn(model, invoked).map(
    ({ relationship }) => relationship.id,
  );
  assert.ok(!permitted.includes("select"));
  assert.ok(!permitted.includes("leave"));
  assert.ok(permitted.includes("search"));

  const returned = route(model, invoked, offer(invoked, "close"), 4);
  assert.equal(returned.kind, "resume");
  assert.equal(returned.resume, at(frame, "o-row"));
  assert.deepEqual(returned.invokedBy, invokedBy);
  assert.deepEqual(
    splice(invoked, returned.remove, [], invoked.next).items,
    frame.items,
  );
});

test("outgoing from an invocation replaces the containing occurrence of its Journey, not its siblings", () => {
  const frame = opened();
  const invoke = route(model, frame, offer(frame, "offer-move"));
  assert.equal(invoke.kind, "enter");
  const moving = apply(frame, invoke, "destination");
  const edit = route(model, moving, offer(moving, "commit-move"));
  assert.equal(edit.kind, "enter");
  assert.equal(edit.remove?.id, "o-page");
  assert.equal(edit.into.slot, undefined);
  const moved = apply(moving, edit, "page");
  assert.ok(!staysOf(moved).some((item) => item.vertex === "destination"));
  assert.equal(at(moved, "o-links"), at(frame, "o-links"));
  assert.notEqual(occurrenceOfJourney(moved, "browse")?.id, "o-page");
});

test("composition from one subjourney replaces its sibling and nothing around it", () => {
  const frame = opened();
  const movement = offer(frame, "open-page");
  assert.equal(movement.source, "o-links");
  const edit = route(model, frame, movement);
  assert.equal(edit.kind, "enter");
  assert.equal(edit.remove?.id, "o-page");
  assert.equal(edit.into.entry, "entry-browse");
  assert.equal(edit.into.slot, "slot-o-page");
  assert.deepEqual(
    apply(frame, edit, "page").items.filter(({ id }) => !id.startsWith("new")),
    [at(frame, "o-shell"), at(frame, "o-links")],
  );
});

test("collection member transitions declare same vs adjacent membership constraints as pure data", () => {
  const locator: Locator = {
    kind: "accessible",
    locator: "locator-item",
    role: "listitem",
    name: "First",
    unique: true,
    features: {},
    relations: [],
    within: [],
  };
  const frame = opened(false, {
    collection: "items",
    state: "item",
    locator,
    name: "First",
  });
  const same = route(model, frame, offer(frame, "select"));
  assert.equal(same.kind, "enter");
  assert.equal(same.membership, "same");
  assert.equal(same.into.target, "items");

  const next = route(model, frame, offer(frame, "neighbour", "forward"));
  assert.equal(next.kind, "enter");
  assert.equal(next.membership, "adjacent");
  assert.equal(next.into.target, "items");
});

test("topology helpers find InvokingTransitions in nested Journeys and the exits of what they invoke", () => {
  const invocations = invokingTransitionsOf(model, "app");
  assert.deepEqual(
    invocations.map(({ id }) => id),
    ["show-details", "offer-move"],
  );
  const topology = topologyOf(invocations[1]!);
  assert.equal(topology.kind, "invoke");
  assert.ok(topology.toEntry);
  const invoked = journeyOfEntry(model, topology.toEntry);
  assert.equal(invoked, "move");
  assert.deepEqual(
    exitTransitionsOf(model, invoked).map(({ id }) => id),
    ["cancel-move"],
  );
});
