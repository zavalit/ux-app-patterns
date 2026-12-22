// The Frame has one occurrence table. The semantic probes exercise recognition and retention.
import assert from "node:assert/strict";
import test from "node:test";
import {
  isStay,
  permittedIn,
  route,
  splice,
  staysOf,
  unresolvedOf,
  type Frame,
  type Occurrence,
  type Edit,
} from "../src/frame.ts";
import { files, fileManager as model } from "./support.ts";

function opened(waiting = false): Frame {
  const item = (
    id: string,
    journey: string,
    vertex: string,
    parent?: string,
  ) => ({
    id,
    slot: "slot-" + id,
    journey: files + journey,
    vertex: files + vertex,
    parent,
  });
  const rows = item("row", "content-rows", "file", "contents");
  const content: Occurrence = waiting
    ? {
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
      item("usage", "usage", "used", "browser"),
      item("navigation", "navigation", "folder-navigation", "browser"),
    ],
  };
}

function offer(frame: Frame, name: string) {
  const found = permittedIn(model, frame).find(
    (item) => item.relationship.id === files + name,
  );
  assert.ok(found, `${name} is not permitted`);
  return found;
}

function apply(frame: Frame, edit: Edit, vertex: string): Frame {
  const { journey, parent, invocation, slot } = edit.into;
  const item = {
    journey,
    parent,
    invocation,
    slot: slot ?? `slot-new-${frame.next}`,
    vertex: files + vertex,
    id: `new-${frame.next}`,
  };
  return splice(frame, edit.remove, [item], frame.next + 1);
}

test("composition targets its sibling slot and leaves retention to recognition", () => {
  const frame = opened();
  const edit = route(model, frame, offer(frame, "sort"));
  assert.ok("into" in edit);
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
  assert.ok("into" in edit);
  const changed = apply(frame, edit, "pending-contents");
  assert.equal(unresolvedOf(changed).length, 0);
  assert.ok(
    changed.items.some(
      (item) => isStay(item) && item.vertex === files + "pending-contents",
    ),
  );
});

test("an invocation suspends source and ancestors and returning keeps the exact source", () => {
  const frame = opened();
  const edit = route(model, frame, offer(frame, "invoke-details"));
  assert.ok("into" in edit);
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
  const returned = route(model, invoked, offer(invoked, "close-details"));
  assert.ok("resume" in returned);
  assert.equal(returned.resume, frame.items[5]);
  assert.deepEqual(
    splice(invoked, returned.remove, [], invoked.next).items,
    frame.items,
  );
});

test("outgoing from an invocation replaces the containing folder, not unrelated usage", () => {
  const frame = opened();
  const invoke = route(model, frame, offer(frame, "offer-move"));
  assert.ok("into" in invoke);
  const moving = apply(frame, invoke, "destination");
  const edit = route(model, moving, offer(moving, "commit-move"));
  assert.ok("into" in edit);
  assert.equal(edit.remove?.id, "folder");
  assert.equal(edit.into.slot, undefined);
  const moved = apply(moving, edit, "folder");
  assert.ok(
    !staysOf(moved).some((item) => item.vertex === files + "destination"),
  );
  assert.ok(moved.items.find((item) => item.id === "usage") === frame.items[6]);
  assert.ok(
    moved.items.find((item) => item.journey === files + "browse")?.id !==
      "folder",
  );
});

test("folder navigation composes the sibling browse Journey without replacing Browser or Usage", () => {
  const frame = opened();
  const movement = offer(frame, "open-folder");
  assert.equal(movement.source, "navigation");
  assert.equal(movement.relationship.type, "CompositionTransition");
  const edit = route(model, frame, movement);
  assert.ok("into" in edit);
  assert.equal(edit.remove?.id, "folder");
  assert.equal(edit.into.entry, files + "entry-browse");
  assert.equal(edit.into.slot, "slot-folder");
  const changed = apply(frame, edit, "folder");
  assert.deepEqual(
    changed.items.filter(({ id }) => !id.startsWith("new")),
    [frame.items[0], frame.items[6], frame.items[7]],
  );
});
