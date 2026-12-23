// The Frame has one occurrence table. The semantic probes exercise recognition and retention.
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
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
import { loadModel } from "../src/model.ts";

const files = "urn:ux-app-patterns:file-manager:";
const model = loadModel(
  fileURLToPath(
    new URL("../../../apps/file-manager/model/model.yamlld", import.meta.url),
  ),
);

function opened(waiting = false, member?: Member): Frame {
  const item = (
    id: string,
    journey: string,
    vertex: string,
    parent?: string,
    itemMember?: Member,
  ) => ({
    kind: "stay" as const,
    id,
    slot: "slot-" + id,
    journey: files + journey,
    vertex: files + vertex,
    parent,
    ...(itemMember ? { member: itemMember } : {}),
  });
  const rows = item("row", "content-rows", "file", "contents", member);
  const content: Occurrence = waiting
    ? {
        kind: "unresolved",
        id: rows.id,
        slot: rows.slot,
        journey: rows.journey,
        parent: rows.parent,
        entry: files + "entry-contents",
        collection: files + "folder-contents",
      }
    : rows;
  return {
    next: 1,
    items: [
      item("browser", "drive", "browser"),
      item("folder", "browse", "folder", "browser"),
      item("controls", "controls", "folder-controls", "folder"),
      item("contents", "contents", "established-contents", "folder"),
      item("result-controls", "view-controls", "result-controls", "contents"),
      content,
      item("navigation", "navigation", "folder-navigation", "browser"),
    ],
  };
}

function offer(frame: Frame, name: string, direction?: "forward" | "backward") {
  const found = permittedIn(model, frame).find(
    (item) =>
      item.relationship.id === files + name && item.direction === direction,
  );
  assert.ok(found, `${name} is not permitted`);
  return found;
}

function apply(frame: Frame, edit: Edit, vertex: string): Frame {
  const { journey, parent, invocation, invokedBy, slot } = edit.into;
  const item = {
    kind: "stay" as const,
    journey,
    parent,
    invocation,
    invokedBy,
    slot: slot ?? `slot-new-${frame.next}`,
    vertex: files + vertex,
    id: `new-${frame.next}`,
  };
  return splice(frame, edit.remove, [item], frame.next + 1);
}

test("composition targets its sibling slot and leaves retention to recognition", () => {
  const frame = opened();
  const edit = route(model, frame, offer(frame, "sort"));
  assert.equal(edit.kind, "enter");
  assert.equal(edit.remove?.id, "row");
  assert.equal(edit.into.slot, "slot-row");
  assert.equal(edit.retain, true);
  const changed = apply(frame, edit, "file");
  assert.notEqual(
    changed.items.find((item) => item.journey === files + "content-rows")?.id,
    "row",
  );
  assert.equal(
    changed.items.find((item) => item.id === "result-controls"),
    frame.items[4],
  );
});

test("an unresolved entry is no State and does not block a sibling movement", () => {
  const frame = opened(true);
  assert.ok(!staysOf(frame).some((item) => item.id === "row"));
  const edit = route(model, frame, offer(frame, "search"));
  assert.equal(edit.kind, "enter");
  const changed = apply(frame, edit, "pending-contents");
  assert.equal(unresolvedOf(changed).length, 0);
  assert.ok(
    changed.items.some(
      (item) => isStay(item) && item.vertex === files + "pending-contents",
    ),
  );
});

test("an invocation suspends source and ancestors and returning records origin and keeps the exact source", () => {
  const frame = opened();
  const edit = route(model, frame, offer(frame, "invoke-details"), 3);
  assert.equal(edit.kind, "enter");
  assert.deepEqual(edit.into.invokedBy, {
    invocation: files + "invoke-details",
    source: "row",
    stepIndex: 3,
  });
  const invoked = apply(frame, edit, "file-details");
  assert.ok(
    !permittedIn(model, invoked).some(
      (item) => item.relationship.id === files + "select-file",
    ),
  );
  assert.ok(
    !permittedIn(model, invoked).some(
      (item) => item.relationship.id === files + "leave-browser",
    ),
  );
  assert.ok(offer(invoked, "search"));
  const returned = route(model, invoked, offer(invoked, "close-details"), 4);
  assert.equal(returned.kind, "resume");
  assert.equal(returned.resume, frame.items[5]);
  assert.deepEqual(returned.invokedBy, {
    invocation: files + "invoke-details",
    source: "row",
    stepIndex: 3,
  });
  assert.deepEqual(
    splice(invoked, returned.remove, [], invoked.next).items,
    frame.items,
  );
});

test("outgoing from an invocation replaces the containing folder, not navigation", () => {
  const frame = opened();
  const invoke = route(model, frame, offer(frame, "offer-move"));
  assert.equal(invoke.kind, "enter");
  const moving = apply(frame, invoke, "destination");
  const edit = route(model, moving, offer(moving, "commit-move"));
  assert.equal(edit.kind, "enter");
  assert.equal(edit.remove?.id, "folder");
  assert.equal(edit.into.slot, undefined);
  const moved = apply(moving, edit, "folder");
  assert.ok(
    !staysOf(moved).some((item) => item.vertex === files + "destination"),
  );
  assert.ok(
    moved.items.find((item) => item.id === "navigation") === frame.items[6],
  );
  assert.ok(
    moved.items.find((item) => item.journey === files + "browse")?.id !==
      "folder",
  );
});

test("folder navigation composes the sibling browse Journey without replacing Browser or Navigation", () => {
  const frame = opened();
  const movement = offer(frame, "open-folder");
  assert.equal(movement.source, "navigation");
  assert.equal(movement.relationship.type, "CompositionTransition");
  const edit = route(model, frame, movement);
  assert.equal(edit.kind, "enter");
  assert.equal(edit.remove?.id, "folder");
  assert.equal(edit.into.entry, files + "entry-browse");
  assert.equal(edit.into.slot, "slot-folder");
  const changed = apply(frame, edit, "folder");
  assert.deepEqual(
    changed.items.filter(({ id }) => !id.startsWith("new")),
    [frame.items[0], frame.items[6]],
  );
});

test("collection member transitions declare same vs adjacent membership constraints as pure data", () => {
  const locator: Locator = {
    kind: "accessible",
    locator: files + "locator-file",
    role: "listitem",
    name: "Report.pdf",
    unique: true,
    features: {},
    relations: [],
    within: [],
  };
  const frame = opened(false, {
    collection: files + "folder-contents",
    state: files + "file",
    locator,
    name: "Report.pdf",
  });
  const self = route(model, frame, offer(frame, "select-file"));
  assert.equal(self.kind, "enter");
  assert.equal(self.membership, "same");
  assert.equal(self.into.target, files + "folder-contents");

  const next = route(
    model,
    frame,
    offer(frame, "folder-contents-adjacent", "forward"),
  );
  assert.equal(next.kind, "enter");
  assert.equal(next.membership, "adjacent");
  assert.equal(next.into.target, files + "folder-contents");
});
