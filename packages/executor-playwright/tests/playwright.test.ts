import assert from "node:assert/strict";
import test from "node:test";
import { isInterrupted } from "../src/dom-registry.ts";
import { canonicalKey, readSnapshot } from "../src/look.ts";

test("canonicalKey produces identical keys regardless of nested property order", () => {
  const first = {
    kind: "accessible",
    locator: "urn:loc",
    role: "button",
    features: { pressed: "true", expanded: "false" },
    relations: [
      {
        target: { kind: "custom", extensions: { b: 2, a: 1 }, within: [] },
        type: "owns",
      },
    ],
  };
  const second = {
    relations: [
      {
        type: "owns",
        target: { within: [], extensions: { a: 1, b: 2 }, kind: "custom" },
      },
    ],
    features: { expanded: "false", pressed: "true" },
    role: "button",
    locator: "urn:loc",
    kind: "accessible",
  };
  assert.equal(canonicalKey(first), canonicalKey(second));
});

test("readSnapshot parses role, escaped names, nested trees, and empty input", () => {
  assert.deepEqual(readSnapshot('- button "Move \\"Report.pdf\\""'), {
    role: "button",
    name: 'Move "Report.pdf"',
  });
  assert.deepEqual(readSnapshot('- complementary:\n  - tree "Folders"'), {
    role: "complementary",
    name: undefined,
  });
  assert.deepEqual(readSnapshot(""), { role: undefined, name: undefined });
});

test("isInterrupted matches browser lifecycle interruptions but not semantic errors", () => {
  assert.equal(
    isInterrupted(
      new Error(
        "Execution context was destroyed, most likely because of a navigation",
      ),
    ),
    true,
  );
  assert.equal(isInterrupted(new Error("Timeout 1000ms exceeded.")), true);
  assert.equal(
    isInterrupted(new Error("The object is not there any more")),
    false,
  );
  assert.equal(isInterrupted("not an error"), false);
});
