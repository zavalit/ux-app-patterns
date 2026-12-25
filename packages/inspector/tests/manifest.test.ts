import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compileManifest } from "../src/manifest.ts";

const context = (...names: readonly string[]) =>
  names.map(
    (name) => `https://ujg.specs.openuji.org/ed/ns/${name}.context.jsonld`,
  );

test("compileManifest projects every ObservationBinding of a State or Command, and the exact source files", () => {
  const directory = mkdtempSync(join(tmpdir(), "inspector-"));
  const write = (name: string, document: object) => {
    const file = join(directory, name);
    writeFileSync(file, JSON.stringify(document));
    return file;
  };
  try {
    const model = write("model.yamlld", {
      "@context": context("core", "graph"),
      imports: ["./observed.yamlld"],
      nodes: [
        { id: "urn:page", type: "State", label: "Start page" },
        { id: "urn:save", type: "Command" },
      ],
    });
    const observed = write("observed.yamlld", {
      "@context": context("core", "surface", "observability"),
      nodes: [
        { id: "urn:page-surface", type: "Surface", graphNode: "urn:page" },
        { id: "urn:save-surface", type: "Surface", graphNode: "urn:save" },
        {
          id: "urn:page-binding",
          type: "ObservationBinding",
          observeSurface: "urn:page-surface",
          locators: ["urn:main"],
        },
        {
          id: "urn:save-binding",
          type: "ObservationBinding",
          observeSurface: "urn:save-surface",
          locators: ["urn:button"],
        },
        { id: "urn:main", type: "AccessibleLocator", role: "main" },
        {
          id: "urn:button",
          type: "AccessibleLocator",
          role: "button",
          contextLocators: ["urn:main"],
        },
      ],
    });
    write("not-imported.yamlld", { "@context": context("core") });

    const main = {
      kind: "accessible",
      locator: "urn:main",
      role: "main",
      features: {},
      relations: [],
      within: [],
    };
    assert.deepEqual(compileManifest(model), {
      entries: [
        { label: "Start page", kind: "state", locators: [main] },
        {
          label: "save",
          kind: "command",
          locators: [
            { ...main, locator: "urn:button", role: "button", within: [main] },
          ],
        },
      ],
      files: [model, observed],
    });
  } finally {
    rmSync(directory, { recursive: true });
  }
});
