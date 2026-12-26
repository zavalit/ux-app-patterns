// How many objects a member binding has to find before any of them is a member.
import assert from "node:assert/strict";
import test from "node:test";
import {
  holdsAll,
  type Description,
  type Expectation,
  type ExpectationQuery,
  type Locator,
  type View,
} from "@ux-app-patterns/execution-model";
import type { Frame } from "../src/frame.ts";
import type { Model, Node } from "../src/model.ts";
import {
  alone,
  candidates,
  NotRecognized,
  situationOf,
} from "../src/observe.ts";

type Expected = Readonly<{
  id: string;
  state: string;
  role: string;
  count?: number;
}>;

/** One collection, whose member States are identified by `bindings`. */
const modelWith = (...bindings: readonly Expected[]): Model => {
  const states = [...new Set(bindings.map(({ state }) => state))];
  const nodes: readonly Node[] = [
    { id: "rows", type: "StateCollection", memberState: states },
    ...states.map((id): Node => ({ id, type: "State" })),
    ...bindings.flatMap(({ id, state, role, count }): Node[] => [
      { id: `surface-${id}`, type: "Surface", graphNode: state },
      {
        id,
        type: "ObservationBinding",
        observeSurface: `surface-${id}`,
        locators: [`locator-${id}`],
        ...(count !== undefined && { expectedMatchCount: count }),
      },
      { id: `locator-${id}`, type: "AccessibleLocator", role },
    ]),
  ];
  return { nodes: new Map(nodes.map((node) => [node.id, node])) };
};

type Shown = Readonly<{ roles: readonly string[]; name: string }>;

/** Shows `objects`. An object with two roles stands for one that two locators find. */
function showing(...objects: readonly Shown[]) {
  const isFound = ({ roles, name }: Shown, { locators }: ExpectationQuery) =>
    locators.every(
      (locator) =>
        locator.kind === "accessible" &&
        (locator.role === undefined || roles.includes(locator.role)) &&
        (locator.name === undefined || locator.name === name),
    );
  const describe = ({ name }: Shown): Description => ({ name });
  const one: View = {
    match: async (query) => {
      const items = objects
        .filter((object) => isFound(object, query))
        .map(describe);
      return { kind: "matched", count: items.length, items };
    },
  };
  const ordered: View = {
    ...one,
    matchOrdered: async (queries) => ({
      kind: "matched",
      items: objects
        .map((object) => ({
          description: describe(object),
          groups: queries.flatMap((query, index) =>
            isFound(object, query) ? [index] : [],
          ),
        }))
        .filter(({ groups }) => groups.length),
    }),
  };
  return { one, ordered };
}

const row = (name: string, ...more: readonly string[]): Shown => ({
  roles: ["row", ...more],
  name,
});

const frameAt = (state: string, name: string): Frame => {
  const locator: Locator = {
    kind: "accessible",
    locator: "locator-plain",
    role: "row",
    name,
    unique: true,
    features: {},
    relations: [],
    within: [],
  };
  return {
    next: 2,
    items: [
      {
        kind: "stay",
        id: "o1",
        slot: "slot-o1",
        journey: "journey",
        vertex: state,
        member: { collection: "rows", state, name, locator },
      },
    ],
  };
};

test("a binding finds members only if it finds exactly as many objects as it expects", async () => {
  const { one, ordered } = showing(row("A"), row("B"));
  const found = async (count?: number) => {
    const model = modelWith({
      id: "plain",
      state: "row",
      role: "row",
      ...(count !== undefined && { count }),
    });
    return Promise.all(
      [one, ordered].map(async (view) =>
        (await candidates({ model, view }, "rows", alone)).map(
          ({ member }) => member.name,
        ),
      ),
    );
  };
  assert.deepEqual(await found(), [
    ["A", "B"],
    ["A", "B"],
  ]);
  assert.deepEqual(await found(2), [
    ["A", "B"],
    ["A", "B"],
  ]);
  for (const count of [0, 1, 99])
    assert.deepEqual(await found(count), [[], []]);
});

test("a binding that is not met neither identifies a member nor puts it in a second State", async () => {
  const model = modelWith(
    { id: "marked", state: "marked-row", role: "marked", count: 2 },
    { id: "plain", state: "row", role: "row" },
  );
  const { ordered: view } = showing(row("A", "marked"), row("B"));
  const found = await candidates({ model, view }, "rows", alone);
  assert.deepEqual(
    found.map(({ member, bindings }) => [
      member.name,
      member.state,
      bindings.map(({ id }) => id),
    ]),
    [
      ["A", "row", ["plain"]],
      ["B", "row", ["plain"]],
    ],
  );
  await situationOf({ model, view }, frameAt("row", "A"), "o1");
});

test("a current member is recognized, and recorded, only while its binding is met", async () => {
  const { ordered: view } = showing(row("A"), row("B"));
  const recorded = async (count: number) => {
    const expectations: Expectation[] = [];
    await situationOf(
      {
        model: modelWith({ id: "plain", state: "row", role: "row", count }),
        view,
      },
      frameAt("row", "A"),
      "o1",
      expectations,
    );
    return expectations;
  };
  const expectations = await recorded(2);
  assert.deepEqual(
    expectations.map(({ subject, count }) => [subject, count]),
    [
      ["row", 1],
      ["plain", 2],
    ],
  );
  assert.equal(await holdsAll(view, expectations), true);
  await assert.rejects(recorded(99), NotRecognized);
});
