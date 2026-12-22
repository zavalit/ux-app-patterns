import assert from "node:assert/strict";
import test from "node:test";
import { executeMaterialisation } from "../src/materialisation.ts";

test("an incomplete saved artifact is refused before opening an executor", async () => {
  let opened = false;
  await assert.rejects(
    executeMaterialisation(
      {
        async withSession() {
          opened = true;
          throw new Error("opened");
        },
      },
      { version: 1, entry: "urn:entry", opening: [], relationships: [] },
    ),
    /Missing observation requirements/,
  );
  assert.equal(opened, false);
});
