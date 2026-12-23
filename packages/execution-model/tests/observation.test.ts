import assert from "node:assert/strict";
import test from "node:test";
import {
  contract,
  holds,
  observe,
  type Expectation,
  type Locator,
  type View,
} from "../src/index.ts";

const button = (name: string, within: readonly Locator[] = []): Locator => ({
  kind: "accessible",
  locator: `urn:loc:${name}`,
  role: "button",
  name,
  features: {},
  relations: [],
  within,
});

test("contract rejects empty ids and preserves exact id", () => {
  assert.equal(contract("ujg/v1").id, "ujg/v1");
  assert.throws(() => contract(""), /nonempty/);
  assert.throws(() => contract("   "), /nonempty/);
});

test("observe and holds distinguish matched, unmatched, absence, and unknown scope", async () => {
  const container = button("Panel");
  const child = button("Save", [container]);
  let panelPresent = true;
  let saveCount = 1;

  const view: View = {
    async match({ locators }) {
      const first = locators[0]!;
      if (first.locator === container.locator) {
        return {
          kind: "matched",
          count: panelPresent ? 1 : 0,
          items: panelPresent ? [{ role: "button", name: "Panel" }] : [],
        };
      }
      if (first.locator === child.locator) {
        return {
          kind: "matched",
          count: saveCount,
          items: Array.from({ length: saveCount }, () => ({
            role: "button",
            name: "Save",
          })),
        };
      }
      return { kind: "unknown" };
    },
  };

  const present: Expectation = { subject: "urn:state:save", locators: [child] };
  assert.equal((await observe(view, present)).kind, "matched");
  assert.equal(await holds(view, present), true);

  saveCount = 0;
  const zeroExpected: Expectation = {
    subject: "urn:state:none",
    locators: [child],
    count: 0,
  };
  assert.equal((await observe(view, zeroExpected)).kind, "matched");
  assert.equal(await holds(view, zeroExpected), true);

  // Missing required scope yields unknown (never false absence).
  panelPresent = false;
  assert.equal((await observe(view, zeroExpected)).kind, "unknown");
  assert.equal(await holds(view, zeroExpected), false);
  assert.equal(
    await holds(view, {
      subject: "urn:state:gone",
      locators: [child],
      absent: true,
    }),
    true,
  );
});
