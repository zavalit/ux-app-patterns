import assert from "node:assert/strict";
import test from "node:test";
import { memberBindingsOf, type Model, type Node } from "../src/model.ts";

const modelOf = (...surfaces: readonly string[]): Model => ({
  nodes: new Map(
    [
      ...surfaces.map((id) => ({ id, type: "Surface", graphNode: "row" })),
      ...surfaces.map((id) => ({
        id: `${id}-binding`,
        type: "ObservationBinding",
        observeSurface: id,
        observationEvent: "presence",
        locators: [],
      })),
    ].map((node) => [node.id, node as unknown as Node]),
  ),
});

test("a member State has one Surface or several, and any of them can identify it", () => {
  const bindingsOf = (...surfaces: readonly string[]) =>
    memberBindingsOf(modelOf(...surfaces), "row").map(({ id }) => id);
  assert.deepEqual(bindingsOf("plain"), ["plain-binding"]);
  assert.deepEqual(bindingsOf("ticked", "unticked"), [
    "ticked-binding",
    "unticked-binding",
  ]);
  assert.throws(() => bindingsOf(), /row requires a member Surface/);
});
