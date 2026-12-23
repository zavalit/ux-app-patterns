import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const packagesDir = fileURLToPath(new URL("../../", import.meta.url));

/** Target acyclic dependency DAG (AGENTS.md). */
const targetDAG: Readonly<Record<string, readonly string[]>> = {
  "execution-model": [],
  runner: ["@ux-app-patterns/execution-model"],
  "executor-playwright": [
    "@ux-app-patterns/execution-model",
    "@playwright/test",
    "yaml",
  ],
  "model-ujg": ["@ux-app-patterns/execution-model", "yaml"],
  host: ["@ux-app-patterns/execution-model", "@ux-app-patterns/runner", "yaml"],
  inspector: [
    "@ux-app-patterns/execution-model",
    "@ux-app-patterns/model-ujg",
    "dom-accessibility-api",
  ],
};

/** Framework-agnostic dev inspector: manifest never sees DOM; overlay never sees UJG; neither sees Astro. */
const inspectorSubpathAllowed: Readonly<Record<string, readonly string[]>> = {
  manifest: ["@ux-app-patterns/execution-model", "@ux-app-patterns/model-ujg"],
  overlay: ["@ux-app-patterns/execution-model", "dom-accessibility-api"],
};

test("packages/inspector subpaths stay framework-agnostic and keep UJG out of the browser overlay (transitively)", () => {
  const inspectorSrc = path.join(packagesDir, "inspector", "src");
  if (!existsSync(inspectorSrc)) return;
  const violations: string[] = [];

  const auditEntry = (
    label: string,
    roots: readonly string[],
    allowed: readonly string[],
  ) => {
    const visited = new Set<string>();
    const queue = [...roots];
    while (queue.length) {
      const file = queue.shift()!;
      if (visited.has(file)) continue;
      visited.add(file);
      const relative = path.relative(packagesDir, file);
      for (const specifier of specifiersOf(readFileSync(file, "utf8"))) {
        if (specifier.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), specifier);
          if (!resolved.startsWith(inspectorSrc + path.sep)) {
            violations.push(
              `${relative} escapes inspector/src via ${specifier} (${label})`,
            );
          } else if (!existsSync(resolved)) {
            violations.push(
              `${relative} has unresolved relative import ${specifier} (${label})`,
            );
          } else {
            queue.push(resolved);
          }
        } else if (specifier.startsWith("node:")) {
          violations.push(
            `${relative} uses node built-in ${specifier} (${label})`,
          );
        } else if (!allowed.includes(specifier)) {
          violations.push(
            `${relative} imports disallowed ${specifier} for ${label}`,
          );
        }
      }
    }
  };

  for (const [subpath, allowed] of Object.entries(inspectorSubpathAllowed)) {
    const entryFile = path.join(inspectorSrc, `${subpath}.ts`);
    if (existsSync(entryFile))
      auditEntry(`inspector/${subpath}`, [entryFile], allowed);
  }
  const sharedTypes = path.join(inspectorSrc, "types.ts");
  if (existsSync(sharedTypes))
    auditEntry(
      "inspector/types.ts",
      [sharedTypes],
      ["@ux-app-patterns/execution-model"],
    );

  assert.deepEqual(violations, []);
});

/** Strict subpath isolation inside packages/focus (enforced once packages/focus exists in Phase 4). */
const focusSubpathAllowed: Readonly<Record<string, readonly string[]>> = {
  invocations: ["@ux-app-patterns/model-ujg"],
  restore: ["@ux-app-patterns/model-ujg", "@ux-app-patterns/execution-model"],
  observer: [
    "@ux-app-patterns/execution-model",
    "@ux-app-patterns/executor-playwright/contract",
  ],
  "navigation-tree": [
    "@ux-app-patterns/execution-model",
    "@ux-app-patterns/executor-playwright/contract",
  ],
  "materialisation-fallback": [
    "@ux-app-patterns/execution-model",
    "@ux-app-patterns/executor-playwright/contract",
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

test("packages form a strict acyclic dependency DAG", () => {
  const violations: string[] = [];
  for (const [pkg, target] of Object.entries(targetDAG)) {
    const srcDir = path.join(packagesDir, pkg, "src");
    if (!existsSync(srcDir)) continue;
    const allowed = new Set(target);
    for (const file of tsFilesOf(srcDir)) {
      const relative = path.relative(packagesDir, file);
      for (const specifier of specifiersOf(readFileSync(file, "utf8"))) {
        if (specifier.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), specifier);
          if (!resolved.startsWith(srcDir + path.sep))
            violations.push(`${relative} escapes src via ${specifier}`);
        } else if (specifier.startsWith("node:")) {
          if (
            pkg === "execution-model" ||
            pkg === "runner" ||
            pkg === "executor-playwright"
          )
            violations.push(`${relative} uses node built-in ${specifier}`);
        } else if (!allowed.has(specifier)) {
          violations.push(`${relative} imports disallowed ${specifier}`);
        }
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("packages/focus subpaths never cross compile-side and runtime-side boundaries (transitively)", () => {
  const focusSrc = path.join(packagesDir, "focus", "src");
  if (!existsSync(focusSrc)) return;
  const violations: string[] = [];

  const auditEntry = (
    label: string,
    roots: readonly string[],
    allowed: readonly string[],
  ) => {
    const visited = new Set<string>();
    const queue = [...roots];
    while (queue.length) {
      const file = queue.shift()!;
      if (visited.has(file)) continue;
      visited.add(file);
      const relative = path.relative(packagesDir, file);
      for (const specifier of specifiersOf(readFileSync(file, "utf8"))) {
        if (specifier.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), specifier);
          if (!resolved.startsWith(focusSrc + path.sep)) {
            violations.push(
              `${relative} escapes focus/src via ${specifier} (${label})`,
            );
          } else if (!existsSync(resolved)) {
            violations.push(
              `${relative} has unresolved relative import ${specifier} (${label})`,
            );
          } else {
            queue.push(resolved);
          }
        } else if (specifier.startsWith("node:")) {
          violations.push(
            `${relative} uses node built-in ${specifier} (${label})`,
          );
        } else if (!allowed.includes(specifier)) {
          violations.push(
            `${relative} imports disallowed ${specifier} for ${label}`,
          );
        }
      }
    }
  };

  for (const [subpath, allowed] of Object.entries(focusSubpathAllowed)) {
    const entryFile = path.join(focusSrc, `${subpath}.ts`);
    const entryDir = path.join(focusSrc, subpath);
    const files = existsSync(entryDir)
      ? tsFilesOf(entryDir)
      : existsSync(entryFile)
        ? [entryFile]
        : [];
    auditEntry(`focus/${subpath}`, files, allowed);
  }

  for (const rootModule of ["index.ts", "kind.ts"]) {
    const full = path.join(focusSrc, rootModule);
    if (existsSync(full)) auditEntry(`focus/${rootModule}`, [full], []);
  }

  assert.deepEqual(violations, []);
});

test("executor-playwright exposes no focus-verification contracts and contract modules stay pure and handle-free", () => {
  const srcDir = path.join(packagesDir, "executor-playwright", "src");
  const violations: string[] = [];
  for (const file of tsFilesOf(srcDir)) {
    const relative = path.relative(packagesDir, file);
    const source = readFileSync(file, "utf8");
    if (/\b(?:targetFocus|TargetFocusStatus)\b/.test(source))
      violations.push(`${relative} leaks focus-verification contract`);
  }

  // Every packages/*/src/contract.ts must be pure data contracts: zero vendor/node imports, zero runtime handles.
  const corePackages = [
    "execution-model",
    "runner",
    "executor-playwright",
    "model-ujg",
    "focus",
    "host",
    "inspector",
  ];
  for (const pkg of corePackages) {
    const contractFile = path.join(packagesDir, pkg, "src", "contract.ts");
    if (existsSync(contractFile)) {
      const source = readFileSync(contractFile, "utf8");
      if (
        /@playwright\/test|\byaml\b|node:|\b(?:ElementHandle|Page|Browser|HTMLElement|Document|Window)\b/.test(
          source,
        )
      )
        violations.push(
          `${pkg}/src/contract.ts leaks vendor runtime or browser handle types`,
        );
    }

    // No non-browser package (except host, whose fixtures/tests wire executor-playwright source) may enable DOM globals.
    if (
      pkg !== "executor-playwright" &&
      pkg !== "host" &&
      pkg !== "inspector"
    ) {
      const tsconfig = path.join(packagesDir, pkg, "tsconfig.json");
      if (existsSync(tsconfig) && /"DOM"/.test(readFileSync(tsconfig, "utf8")))
        violations.push(`${pkg}/tsconfig.json enables browser DOM globals`);
    }

    // No unsafe never/any casts in unit tests (catches leaky seams that require fake stubs).
    const testsDir = path.join(packagesDir, pkg, "tests");
    if (existsSync(testsDir)) {
      for (const file of tsFilesOf(testsDir)) {
        if (!file.endsWith(".test.ts")) continue;
        const relative = path.relative(packagesDir, file);
        const source = readFileSync(file, "utf8");
        if (/\bas\s+(?:never|any)\b/.test(source))
          violations.push(`${relative} uses an unsafe never/any cast`);
      }
    }

    // No bare `catch {` or `.catch(() => "")` silent error swallowing in src/.
    const pkgSrc = path.join(packagesDir, pkg, "src");
    if (existsSync(pkgSrc)) {
      for (const file of tsFilesOf(pkgSrc)) {
        const relative = path.relative(packagesDir, file);
        const source = readFileSync(file, "utf8");
        if (/\bcatch\s*\{/.test(source))
          violations.push(`${relative} uses bare 'catch {' without inspection`);
        if (/\.catch\(\(\)\s*=>\s*["']{2}\)/.test(source))
          violations.push(`${relative} swallows errors into empty string`);
      }
    }
  }

  assert.deepEqual(violations, []);
});

test("execution-model, runner, and model-ujg manifests have no Playwright dependency", () => {
  for (const pkg of ["execution-model", "runner", "model-ujg"]) {
    const manifestPath = path.join(packagesDir, pkg, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<
      string,
      Record<string, string> | undefined
    >;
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

test("execution-model never introduces platform UX focus queries or UJG ontology imports", () => {
  const srcDir = path.join(packagesDir, "execution-model", "src");
  const violations: string[] = [];
  for (const file of tsFilesOf(srcDir)) {
    const relative = path.relative(packagesDir, file);
    const source = readFileSync(file, "utf8");
    if (/\bfocused\s*\(/.test(source))
      violations.push(`${relative} exposes platform focus query`);
    if (/@ux-app-patterns\/model-ujg/.test(source))
      violations.push(`${relative} references model-ujg`);
  }
  assert.deepEqual(violations, []);
});
