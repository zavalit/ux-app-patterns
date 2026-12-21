// The occurrence lifecycle on the file manager's own model, without a page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  complete,
  destinationOf,
  difference,
  enter,
  establish,
  memberAmong,
  occurrencesOf,
  offersOf,
  openFrame,
  type Frame,
  type Member,
  type Place,
} from "../src/frame.ts";
import { loadModel } from "../src/model.ts";

const model = loadModel(
  fileURLToPath(
    new URL("../../../apps/file-manager/model/model.yamlld", import.meta.url),
  ),
);
const urn = (name: string) => `urn:ux-app-patterns:file-manager:${name}`;

const member = (
  collection: string,
  name: string,
  index = 0,
  of = 1,
): Member => ({
  collection: urn(collection),
  objects: [{ binding: urn("binding"), role: "listitem", name }],
  position: { index, of },
});
const place = (vertex: string, children: Place["children"] = []): Place => ({
  vertex: urn(vertex),
  children,
});
const established = place("established-contents", [
  { journey: urn("view-controls"), at: place("result-controls") },
  {
    journey: urn("content-rows"),
    at: { ...place("file"), member: member("folder-contents", "a.txt") },
  },
]);
const folder = (name: string): Place => ({
  ...place("folder", [
    { journey: urn("controls"), at: place("folder-controls") },
    { journey: urn("contents"), at: established },
  ]),
  member: member("folders", name),
});
const opened = openFrame(
  urn("drive"),
  place("browser", [
    { journey: urn("browse"), at: folder("One") },
    { journey: urn("usage"), at: place("used") },
  ]),
);

const offered = (frame: Frame, name: string) => {
  const found = offersOf(model, frame).find(
    ({ relationship }) => relationship.id === urn(name),
  );
  assert.ok(found, `${name} is offered`);
  return found;
};
const take = (frame: Frame, name: string, at: Place) =>
  enter(model, frame, offered(frame, name), at);
const vertices = (stays: readonly { vertex: string }[]) =>
  stays.map(({ vertex }) => vertex.slice(urn("").length)).sort();

test("a CompositionTransition keeps its source and replaces the sibling's stay", () => {
  const after = take(opened, "search", place("pending-contents"));
  const { entered, left, retained } = difference(opened, after);
  assert.deepEqual(vertices(entered), ["pending-contents"]);
  assert.deepEqual(vertices(left), [
    "established-contents",
    "file",
    "result-controls",
  ]);
  assert.deepEqual(vertices(retained), [
    "browser",
    "folder",
    "folder-controls",
    "used",
  ]);
});

test("a CompositionTransition to the vertex that is current changes nothing", () => {
  const pending = take(opened, "search", place("pending-contents"));
  assert.equal(take(pending, "search", place("pending-contents")), pending);
});

test("an action on a member enters a new stay at the same member", () => {
  const offer = offered(opened, "select-file");
  assert.deepEqual(destinationOf(model, opened, offer), {
    vertex: urn("file"),
    member: member("folder-contents", "a.txt"),
  });
  const after = enter(model, opened, offer, {
    ...place("file"),
    member: member("folder-contents", "a.txt"),
  });
  assert.deepEqual(vertices(difference(opened, after).entered), ["file"]);
  assert.deepEqual(vertices(difference(opened, after).left), ["file"]);
});

test("an invocation suspends its source and what contains it, and leaves siblings available", () => {
  const invoked = take(opened, "move-selected", place("destination"));
  const { left, suspended } = difference(opened, invoked);
  assert.deepEqual(left, []);
  assert.deepEqual(vertices(suspended), ["result-controls"]);
  const names = offersOf(model, invoked).map(({ relationship }) =>
    relationship.id.slice(urn("").length),
  );
  assert.ok(!names.includes("move-selected"));
  assert.ok(!names.includes("open-folder"));
  assert.ok(names.includes("select-file"));
  assert.ok(names.includes("cancel-move"));
});

test("reaching the invoked Journey's exit resumes the same occurrences", () => {
  const invoked = take(opened, "move-selected", place("destination"));
  const cancel = offered(invoked, "cancel-move");
  assert.ok("exit" in destinationOf(model, invoked, cancel));
  const resumed = complete(invoked, cancel);
  assert.deepEqual(resumed.root, opened.root);
  assert.deepEqual(vertices(difference(invoked, resumed).resumed), [
    "result-controls",
  ]);
  const again = take(resumed, "move-selected", place("destination"));
  assert.equal(difference(invoked, again).entered.length, 1);
});

test("an OutgoingTransition cancels the invocation and establishes the entered Journey afresh", () => {
  const invoked = take(opened, "move-selected", place("destination"));
  const after = take(invoked, "commit-move", folder("One"));
  const { entered, retained } = difference(invoked, after);
  assert.deepEqual(vertices(retained), ["browser", "used"]);
  assert.deepEqual(vertices(entered), [
    "established-contents",
    "file",
    "folder",
    "folder-controls",
    "result-controls",
  ]);
});

test("a member transition enters another member and nothing of the former one stays", () => {
  const offer = offered(opened, "open-folder");
  assert.deepEqual(destinationOf(model, opened, offer), {
    vertex: urn("folders"),
    other: member("folders", "One"),
  });
  const after = enter(model, opened, offer, folder("Two"));
  assert.deepEqual(vertices(difference(opened, after).retained), [
    "browser",
    "used",
  ]);
});

test("an entry with several members is no stay, blocks nothing, and is established once", () => {
  const arrival = {
    entry: urn("entry-contents"),
    collection: urn("folder-contents"),
  };
  const arrived = openFrame(
    urn("drive"),
    place("browser", [
      { journey: urn("view-controls"), at: place("result-controls") },
      { journey: urn("content-rows"), at: arrival },
    ]),
  );
  assert.ok(offered(arrived, "invoke-create"));
  assert.throws(() => offered(arrived, "select-file"));

  const rows = occurrencesOf(arrived).find(
    ({ journey }) => journey.journey === urn("content-rows"),
  )!.journey;
  const file = {
    ...place("file"),
    member: member("folder-contents", "b.txt", 1, 3),
  };
  const after = establish(arrived, rows.id, file);
  assert.deepEqual(vertices(difference(arrived, after).entered), ["file"]);
  assert.deepEqual(difference(arrived, after).left, []);
  assert.throws(() => establish(after, rows.id, file), /not arriving/);

  const [forward, backward] = offersOf(model, after).filter(
    ({ relationship }) => relationship.type === "AdjacentTransition",
  );
  assert.deepEqual(
    [forward?.direction, backward?.direction],
    ["forward", "backward"],
  );
  const crossed = enter(model, after, forward!, {
    ...place("file"),
    member: member("folder-contents", "c.txt", 2, 3),
  });
  assert.deepEqual(vertices(difference(after, crossed).left), ["file"]);
  assert.deepEqual(vertices(difference(after, crossed).retained), [
    "browser",
    "result-controls",
  ]);
});

test("members that look alike are told apart by place only while their number is the same", () => {
  const twins = (of: number) =>
    Array.from({ length: of }, (_, index) => ({
      member: member("folder-contents", "a.txt", index, of),
    }));
  const second = twins(2)[1]!.member;
  assert.equal(memberAmong(twins(2), second)?.member.position.index, 1);
  assert.equal(memberAmong(twins(3), second), undefined);
  assert.equal(
    memberAmong([{ member: member("folder-contents", "a.txt", 4, 9) }], second)
      ?.member.position.index,
    4,
  );

  const keyed = twins(2).map(({ member: { objects, ...rest } }) => ({
    member: { ...rest, objects: [{ ...objects[0]!, key: "same" }] },
  }));
  assert.equal(memberAmong(keyed, keyed[1]!.member), undefined);
});
