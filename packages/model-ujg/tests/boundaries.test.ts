import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const srcDir = fileURLToPath(new URL("../src/", import.meta.url));
const files = readdirSync(srcDir)
  .filter((name) => name.endsWith(".ts"))
  .sort();

test("raw model node storage is accessed only inside model.ts", () => {
  const leaks = files.filter(
    (name) =>
      name !== "model.ts" &&
      /\bmodel\.nodes\.get\(/.test(
        readFileSync(path.join(srcDir, name), "utf8"),
      ),
  );
  assert.deepEqual(leaks, []);
});

test("orchestration does not reach into observation scope internals", () => {
  for (const name of ["realize.ts", "resolve.ts"]) {
    const source = readFileSync(path.join(srcDir, name), "utf8");
    assert.equal(
      /\b(?:context\.scope|context\.regions|matches\()/.test(source),
      false,
      `${name} accesses observation internals directly`,
    );
  }
});

test("observation, frame routing, and orchestration use model projections rather than raw node queries", () => {
  for (const name of ["observe.ts", "frame.ts", "realize.ts", "resolve.ts"]) {
    const source = readFileSync(path.join(srcDir, name), "utf8");
    assert.equal(
      /\b(?:nodeOf|nodesOf)\(/.test(source),
      false,
      `${name} queries raw ontology nodes directly`,
    );
  }
});

test("package barrel keeps internal observation context and situation plumbing private", () => {
  const indexSource = readFileSync(path.join(srcDir, "index.ts"), "utf8");
  assert.equal(
    /\b(?:situationOf|Context|Reading)\b/.test(indexSource),
    false,
    "index.ts leaks internal observation state",
  );
});

test("model-ujg has zero platform modality, gesture, focus, or synthetic locator coupling", () => {
  const forbidden = [
    /\b(?:pointer|keyboard|tap|pointAt|focusMove|moveFocus|focusStep|focused|moveKind)\b/,
    /urn:derived:accessible-object/,
  ];
  const violations: string[] = [];
  for (const name of files) {
    const source = readFileSync(path.join(srcDir, name), "utf8");
    for (const pattern of forbidden) {
      if (pattern.test(source))
        violations.push(`${name} matches forbidden ${pattern}`);
    }
  }
  assert.deepEqual(violations, []);
});
