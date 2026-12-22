import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const packagesDir = fileURLToPath(new URL("../../", import.meta.url));

const allowedExternal: Readonly<Record<string, readonly string[]>> = {
  "execution-model": [],
  "executor-playwright": [
    "@ux-app-patterns/execution-model",
    "@playwright/test",
    "yaml",
  ],
  "model-ujg": ["@ux-app-patterns/execution-model", "yaml"],
  host: [
    "@ux-app-patterns/execution-model",
    "@ux-app-patterns/model-ujg",
    "yaml",
  ],
};

function tsFilesOf(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...tsFilesOf(full));
    else if (entry.name.endsWith(".ts")) result.push(full);
  }
  return result;
}

function specifiersOf(source: string): string[] {
  return [...source.matchAll(/\b(?:from|import)\s+["']([^"']+)["']/g)].map(
    (match) => match[1]!,
  );
}

test("the four journey-mesh-aligned packages form a strict acyclic dependency DAG", () => {
  const violations: string[] = [];
  for (const [pkg, allowed] of Object.entries(allowedExternal)) {
    const srcDir = path.join(packagesDir, pkg, "src");
    for (const file of tsFilesOf(srcDir)) {
      const relative = path.relative(packagesDir, file);
      for (const specifier of specifiersOf(readFileSync(file, "utf8"))) {
        if (specifier.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), specifier);
          if (!resolved.startsWith(srcDir + path.sep))
            violations.push(`${relative} escapes src via ${specifier}`);
        } else if (specifier.startsWith("node:")) {
          if (pkg === "execution-model" || pkg === "executor-playwright")
            violations.push(`${relative} uses node built-in ${specifier}`);
        } else if (!allowed.includes(specifier)) {
          violations.push(`${relative} imports disallowed ${specifier}`);
        }
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("execution-model and model-ujg manifests have no Playwright dependency", () => {
  for (const pkg of ["execution-model", "model-ujg"]) {
    const manifest = JSON.parse(
      readFileSync(path.join(packagesDir, pkg, "package.json"), "utf8"),
    ) as Record<string, Record<string, string> | undefined>;
    const allDeps = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    };
    assert.equal(
      "@playwright/test" in allDeps,
      false,
      `${pkg} depends on Playwright`,
    );
    assert.equal(
      "playwright" in allDeps,
      false,
      `${pkg} depends on Playwright`,
    );
  }
});
