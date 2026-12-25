// Which Frames a graph search may treat as the same.
import assert from "node:assert/strict";
import test from "node:test";
import { frameKey, type Frame, type Occurrence } from "../src/frame.ts";

const source = (id: string, vertex = "urn:page"): Occurrence => ({
  kind: "stay",
  id,
  slot: `slot-${id}`,
  journey: "urn:app",
  vertex,
});

/** A dialog that `invocation` opened from `opener`. */
const dialog = (
  invocation: string,
  opener = source("o1"),
  stepIndex = 0,
): Frame => ({
  next: 9,
  items: [
    opener,
    {
      kind: "stay",
      id: "o2",
      slot: "slot-o2",
      journey: "urn:dialog",
      vertex: "urn:confirm",
      parent: opener.id,
      invocation: true,
      invokedBy: { invocation, source: opener.id, stepIndex },
    },
  ],
});

const waitingAt = (entry: string): Frame => ({
  next: 9,
  items: [
    {
      kind: "unresolved",
      id: "o1",
      slot: "slot-o1",
      journey: "urn:app",
      entry,
      collection: "urn:rows",
    },
  ],
});

test("one dialog opened by two Transitions, or from two States, is not the same Frame", () => {
  const key = frameKey(dialog("urn:toolbar"));
  assert.notEqual(key, frameKey(dialog("urn:menu")));
  assert.notEqual(
    key,
    frameKey(dialog("urn:toolbar", source("o1", "urn:other-page"))),
  );
});

test("occurrence ids and step indexes do not make equal Frames different", () => {
  assert.equal(
    frameKey(dialog("urn:toolbar")),
    frameKey(dialog("urn:toolbar", source("o7"), 5)),
  );
});

test("entries of one collection that wait at different JourneyEntries are not the same Frame", () => {
  assert.notEqual(
    frameKey(waitingAt("urn:first-entry")),
    frameKey(waitingAt("urn:second-entry")),
  );
});
