import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const packagesDir = path.join(repoRoot, "packages");

/** Target acyclic dependency DAG (AGENTS.md). */
const targetDAG: Readonly<Record<string, readonly string[]>> = {
  "execution-model": [],
  runner: ["@ux-app-patterns/execution-model"],
  "executor-playwright": [
    "@ux-app-patterns/execution-model",
    "@playwright/test",
    "@playwright/test/package.json",
    "yaml",
  ],
  "model-ujg": ["@ux-app-patterns/execution-model", "yaml"],
  host: [
    "@ux-app-patterns/execution-model",
    "@ux-app-patterns/runner",
    "ajv",
    "yaml",
  ],
  inspector: [
    "@ux-app-patterns/execution-model",
    "@ux-app-patterns/model-ujg",
    "dom-accessibility-api",
  ],
  cli: ["@ux-app-patterns/execution-model", "@ux-app-patterns/host"],
  "vendor-nextcloud": ["@ux-app-patterns/execution-model"],
};

/** Node built-ins these packages may use; every other one is a violation. */
const nodeBuiltinsAllowed: Readonly<Record<string, readonly string[]>> = {
  "execution-model": [],
  runner: [],
  // Publishes format metadata next to the traces it writes.
  "executor-playwright": ["node:fs/promises"],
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
  shortcuts: [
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

/** Every file a package owns, without what is installed or generated. */
function ownFilesOf(dir: string): string[] {
  const skipped = ["node_modules", "dist", "generated", "test-results"];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (!entry.isDirectory()) return [full];
    return skipped.includes(entry.name) || entry.name.startsWith(".")
      ? []
      : ownFilesOf(full);
  });
}

const directoriesIn = (dir: string) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);

test("the keyboard executor knows no key by name; only materialisers do", () => {
  const mode = "executor-playwright/src/input-modes/";
  for (const file of ["keyboard.ts", "keyboard-probe.ts"])
    assert.doesNotMatch(
      readFileSync(path.join(packagesDir, mode, file), "utf8"),
      /["'`](?:Shift\+)?(?:Tab|Enter|Space|Escape|Home|End|Arrow\w+)["'`]/,
    );
});

test("packages and tests/mesh know no example: neither its path, its model, its package nor a file of its own", () => {
  const examples = ["apps", "examples"].map((directory) =>
    directoriesIn(path.join(repoRoot, directory)),
  );
  assert.ok(examples.every(({ length }) => length));
  const all = examples.flat();
  const names = all.join("|");
  const example = `\\b(?:apps|examples)/(?:${names})\\b|urn:ux-app-patterns:(?:${names}):|@ux-app-patterns/(?:${names})\\b|["'\`](?:${names})/`;
  const mentions = (dir: string, forbidden: RegExp) =>
    ownFilesOf(dir).flatMap((file) => {
      const relative = path.relative(repoRoot, file);
      if (all.some((name) => path.basename(file).startsWith(`${name}.`)))
        return [`${relative} is named after an example`];
      if (
        !/\.(?:[cm]?[jt]s|json|ya?mlld|ya?ml|svelte|astro|css|html|md)$/.test(
          file,
        )
      )
        return [];
      const [found] = forbidden.exec(readFileSync(file, "utf8")) ?? [];
      return found ? [`${relative} refers to ${found}`] : [];
    });
  assert.deepEqual(
    [
      ...mentions(packagesDir, new RegExp(`${example}|\\btests/mesh\\b`)),
      ...mentions(path.join(repoRoot, "tests/mesh"), new RegExp(example)),
    ],
    [],
  );
});

/**
 * Signs that the service of a Compose file prepares an application besides running it. They are taken from what a
 * service does, not from the programs it names: any of them may be how an application is started.
 */
function preparationIn(service: Readonly<Record<string, unknown>>): string[] {
  const { entrypoint, command, depends_on: dependencies } = service;
  const words = [entrypoint, command].flat().join(" ");
  return [
    ...("post_start" in service ? ["runs commands after its start"] : []),
    ...(/&&|[;|\n]/.test(words) ? ["runs more than its own process"] : []),
    ...(JSON.stringify(dependencies ?? {}).includes("completed_successfully")
      ? ["waits for a service that only prepares something"]
      : []),
  ];
}

test("deployments of examples run applications and leave their preparation to declared components", () => {
  const violations = ownFilesOf(path.join(repoRoot, "examples")).flatMap(
    (file) => {
      const isImage = /^(?:Docker|Container)file/.test(path.basename(file));
      const source = readFileSync(file, "utf8");
      const services = /\.ya?ml$/.test(file)
        ? Object.entries(parse(source, { merge: true }).services ?? {})
        : [];
      if (!isImage && !services.length) return [];
      return [
        ...(source.includes("/docker-entrypoint-")
          ? ["fills a directory of scripts that an image runs"]
          : []),
        ...services.flatMap(([name, service]) =>
          preparationIn(service as Readonly<Record<string, unknown>>).map(
            (sign) => `${name} ${sign}`,
          ),
        ),
      ].map((sign) => `${path.relative(repoRoot, file)}: ${sign}`);
    },
  );
  assert.deepEqual(violations, []);
});

test("tests/mesh uses packages only through their exports", () => {
  const meshDir = path.join(repoRoot, "tests/mesh");
  const violations = ownFilesOf(meshDir)
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) =>
      specifiersOf(readFileSync(file, "utf8"))
        .filter(
          (specifier) =>
            specifier.startsWith(".") &&
            !path
              .resolve(path.dirname(file), specifier)
              .startsWith(meshDir + path.sep),
        )
        .map(
          (specifier) =>
            `${path.relative(repoRoot, file)} imports ${specifier}`,
        ),
    );
  assert.deepEqual(violations, []);
});

test("packages hold no browser tests", () => {
  const violations = ownFilesOf(packagesDir)
    .filter((file) =>
      /\.spec\.[jt]s$|^playwright\.config\./.test(path.basename(file)),
    )
    .map((file) => path.relative(packagesDir, file));
  assert.deepEqual(violations, []);
});

test("every package is governed, and its manifest and tests depend on nothing beyond the DAG", () => {
  const packageName = (specifier: string) =>
    specifier
      .split("/")
      .slice(0, specifier.startsWith("@") ? 2 : 1)
      .join("/");
  const governed: Readonly<Record<string, readonly string[]>> = {
    ...targetDAG,
    focus: Object.values(focusSubpathAllowed).flat(),
  };
  // The design system is governed by scripts/boundaries.mjs.
  assert.deepEqual(
    directoriesIn(packagesDir)
      .filter((name) => name !== "design-system")
      .sort(),
    Object.keys(governed).sort(),
  );

  const violations: string[] = [];
  for (const [pkg, target] of Object.entries(governed)) {
    const root = path.join(packagesDir, pkg);
    const allowed = new Set(target.map(packageName));
    const manifest = JSON.parse(
      readFileSync(path.join(root, "package.json"), "utf8"),
    ) as Record<string, Record<string, string> | undefined>;
    for (const name of Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    }))
      if (!allowed.has(name)) violations.push(`${pkg} depends on ${name}`);

    const testsDir = path.join(root, "tests");
    if (!existsSync(testsDir)) continue;
    for (const file of tsFilesOf(testsDir)) {
      const relative = path.relative(packagesDir, file);
      for (const specifier of specifiersOf(readFileSync(file, "utf8"))) {
        if (specifier.startsWith("node:")) continue;
        const inside = specifier.startsWith(".")
          ? path
              .resolve(path.dirname(file), specifier)
              .startsWith(root + path.sep)
          : target.includes(specifier);
        if (!inside) violations.push(`${relative} imports ${specifier}`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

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
          if (nodeBuiltinsAllowed[pkg]?.includes(specifier) === false)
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
    "cli",
    "vendor-nextcloud",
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

    // No non-browser package may enable DOM globals.
    if (pkg !== "executor-playwright" && pkg !== "inspector") {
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

test("model-ujg, runner, and focus remain independent of evidence publication and discovery", () => {
  const violations: string[] = [];
  for (const pkg of ["model-ujg", "runner", "focus"]) {
    const srcDir = path.join(packagesDir, pkg, "src");
    if (!existsSync(srcDir)) continue;
    for (const file of tsFilesOf(srcDir)) {
      const relative = path.relative(packagesDir, file);
      const source = readFileSync(file, "utf8");
      if (
        /\b(?:EvidenceCollection|readEvidenceCollection|withEvidence|planScope|beginExecution|scope\.json|execution\.json)\b/.test(
          source,
        )
      )
        violations.push(
          `${relative} references evidence publication internals`,
        );
    }
  }
  assert.deepEqual(violations, []);
});
