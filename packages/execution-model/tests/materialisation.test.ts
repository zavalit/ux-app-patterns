import assert from "node:assert/strict";
import test from "node:test";
import {
  executeMaterialisation,
  type Materialisation,
} from "../src/materialisation.ts";

test("an incomplete saved artifact is refused before opening an executor", async () => {
  let opened = false;
  const executor = {
    async withSession() {
      opened = true;
      throw new Error("opened");
    },
  };
  await assert.rejects(
    executeMaterialisation(executor, {
      version: 2,
      entry: "urn:entry",
      opening: [],
      relationships: [],
    }),
    /Missing observation requirements/,
  );
  await assert.rejects(
    executeMaterialisation(executor, {
      version: 1,
      entry: "urn:entry",
      opening: [],
      relationships: [],
    } as unknown as Materialisation),
    /Unsupported materialisation/,
  );
  assert.equal(opened, false);
});
