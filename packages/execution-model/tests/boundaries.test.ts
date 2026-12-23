import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const srcDir = fileURLToPath(new URL("../src/", import.meta.url));
const files = readdirSync(srcDir)
  .filter((name) => name.endsWith(".ts"))
  .sort();

test("execution-model contains zero platform UX, modality, synthetic locator, Ref, or replay-loop concepts", () => {
  const forbidden = [
    /\b(?:focus|focused|focusStep|moveFocus|FocusMoveKind|FocusMovement)\b/i,
    /\b(?:pointer|keyboard|tap|pointAt)\b/,
    /\b(?:RefQuery|NotPortable|executeMaterialisation)\b/,
    /\b(?:address|portable|project)\s*\(/,
    /urn:derived:accessible-object/,
    /\btype\s+Ref\b/,
    /\binterface\s+Hand\b/,
  ];
  const violations: string[] = [];
  for (const file of files) {
    const source = readFileSync(path.join(srcDir, file), "utf8");
    for (const pattern of forbidden) {
      if (pattern.test(source))
        violations.push(`${file} matches forbidden pattern ${pattern}`);
    }
  }
  assert.deepEqual(violations, []);
});
