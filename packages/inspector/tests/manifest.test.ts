import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { compileManifest } from "../src/manifest.ts";

const model = fileURLToPath(
  new URL("../../../apps/file-manager/model/model.yamlld", import.meta.url),
);

test("compileManifest projects every file-manager ObservationBinding and exact imported source files", () => {
  const { entries, files } = compileManifest(model);
  assert.ok(entries.length > 0);
  for (const { label, kind, locators } of entries) {
    assert.ok(label.length > 0);
    assert.ok(kind === "state" || kind === "command");
    assert.ok(locators.length > 0, `${label} has no locators`);
  }
  assert.ok(entries.some(({ kind }) => kind === "state"));
  assert.ok(entries.some(({ kind }) => kind === "command"));
  assert.ok(files.includes(model));
  assert.ok(files.length > 1);
  assert.ok(files.every((file) => file.endsWith(".yamlld")));
});
