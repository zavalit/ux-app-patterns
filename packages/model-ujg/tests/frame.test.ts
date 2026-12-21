// What the Graph says about occurrences, without any interface.
import assert from "node:assert/strict";
import test from "node:test";
import type { Ref } from "../src/executor.ts";
import {
  complete,
  enter,
  openFrame,
  permittedIn,
  resolveEntry,
  staysOf,
  unresolvedOf,
  type Frame,
  type Place,
  type Unresolved,
} from "../src/frame.ts";
import { files, fileManager as model } from "./support.ts";

const place = (
  vertex: string,
  children: Record<string, Place | Unresolved> = {},
): Place => ({
  vertex: files + vertex,
  children: Object.entries(children).map(([journey, at]) => ({
    journey: files + journey,
    at,
  })),
});
const row = (ref: string): Place => ({
  ...place("file"),
  member: {
    collection: `${files}folder-contents`,
    state: `${files}file`,
    objects: [{ binding: `${files}binding-file`, ref: ref as Ref }],
  },
});
const waiting: Unresolved = {
  entry: `${files}entry-contents`,
  collection: `${files}folder-contents`,
};
const opened = (rows: Place | Unresolved) =>
  openFrame(
    `${files}drive`,
    place("browser", {
      browse: place("folder", {
        controls: place("folder-controls"),
        contents: place("established-contents", {
          "view-controls": place("result-controls"),
          "content-rows": rows,
        }),
      }),
      usage: place("used"),
    }),
  );

const offer = (frame: Frame, name: string) => {
  const found = permittedIn(model, frame).find(
    ({ relationship }) => relationship.id === files + name,
  );
  assert.ok(found, `${name} is not permitted`);
  return found;
};
const at = (frame: Frame, vertex: string) =>
  staysOf(frame).find((stay) => stay.vertex === files + vertex)?.id;

test("re-entering a collection at the same member retains its occurrence, and at another one replaces it", () => {
  const frame = opened(row("a"));
  const sort = offer(frame, "sort");
  assert.equal(enter(model, frame, sort, row("a")), frame);
  const other = enter(model, frame, sort, row("b"));
  assert.notEqual(at(other, "file"), at(frame, "file"));
  assert.equal(at(other, "result-controls"), at(frame, "result-controls"));
});

test("an unresolved entry is no State, and its siblings go on", () => {
  const frame = opened(waiting);
  assert.equal(at(frame, "file"), undefined);
  const pending = enter(
    model,
    frame,
    offer(frame, "search"),
    place("pending-contents"),
  );
  assert.ok(at(pending, "pending-contents"));
  assert.deepEqual(unresolvedOf(pending), []);
  const [entry] = unresolvedOf(frame);
  assert.ok(at(resolveEntry(frame, entry!.id, row("a")), "file"));
});

test("an invocation suspends its source and what contains it, and its exit resumes the same occurrence", () => {
  const frame = opened(row("a"));
  const invoked = enter(
    model,
    frame,
    offer(frame, "invoke-details"),
    place("file-details"),
  );
  const permitted = permittedIn(model, invoked).map(
    ({ relationship }) => relationship.id,
  );
  assert.ok(!permitted.includes(`${files}select-file`));
  assert.ok(!permitted.includes(`${files}leave-browser`));
  assert.ok(permitted.includes(`${files}search`));
  const { source } = offer(invoked, "close-details");
  assert.deepEqual(complete(invoked, source).root, frame.root);
});

test("leaving an invoked Journey through an OutgoingTransition enters the containing experience afresh", () => {
  const frame = opened(row("a"));
  const moving = enter(
    model,
    frame,
    offer(frame, "offer-move"),
    place("destination"),
  );
  const moved = enter(
    model,
    moving,
    offer(moving, "commit-move"),
    place("folder"),
  );
  assert.equal(at(moved, "destination"), undefined);
  assert.notEqual(at(moved, "folder"), at(frame, "folder"));
  assert.equal(at(moved, "used"), at(frame, "used"));
});
