import { readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const root = fileURLToPath(new URL("../", import.meta.url));
const apps = await readdir(path.join(root, "apps"));
const ds = "@ux-app-patterns/design-system";
// Tooling and tests may use these; what an app ships may not, which the source check below enforces.
const development = new Set(
  [
    "inspector",
    "execution-model",
    "executor-playwright",
    "focus",
    "model-ujg",
  ].map((name) => "@ux-app-patterns/" + name),
);
const pkg = async (dir) =>
  JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
const design = path.join(root, "packages/design-system");
const supported = new Set(
  Object.keys((await pkg(design)).exports).map((k) => ds + k.slice(1)),
);
for (const dir of [
  design,
  ...apps.map((app) => path.join(root, "apps", app)),
]) {
  const manifest = await pkg(dir);
  if (dir !== design && manifest.dependencies[ds] !== "workspace:*")
    throw Error("Missing public dependency: " + dir);
  const runtimeDeps = Object.keys({
    ...manifest.dependencies,
    ...manifest.peerDependencies,
  });
  const devDeps = Object.keys({ ...manifest.devDependencies });
  if (
    runtimeDeps.some((n) => n.startsWith("@ux-app-patterns/") && n !== ds) ||
    devDeps.some(
      (n) =>
        n.startsWith("@ux-app-patterns/") &&
        n !== ds &&
        (dir === design || !development.has(n)),
    )
  )
    throw Error("Application dependency: " + dir);
  for (const file of await readdir(path.join(dir, "src"), {
    recursive: true,
  })) {
    if (!/\.(ts|js|svelte|astro|css)$/.test(file)) continue;
    const full = path.join(dir, "src", file);
    if (!(await realpath(full)).startsWith(dir + path.sep))
      throw Error("External source symlink " + full);
    const source = await readFile(full, "utf8");
    const specifiers = ts
      .preProcessFile(source, true, true)
      .importedFiles.map((v) => v.fileName);
    for (const match of source.matchAll(
      /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|@import\s*)["']([^"']+)["']/g,
    ))
      specifiers.push(match[1]);
    for (const id of specifiers) {
      if (
        (id.startsWith(".") &&
          !path.resolve(path.dirname(full), id).startsWith(dir + path.sep)) ||
        (id.startsWith("@ux-app-patterns/") && !supported.has(id)) ||
        id.startsWith("/") ||
        id.includes("/model.yamlld")
      )
        throw Error("Private import " + id + " in " + full);
    }
    if (
      dir !== design &&
      /\{@html\b|\.innerHTML\s*=|\.cloneNode\(|\b(?:localStorage|sessionStorage|indexedDB)\b/.test(
        source,
      )
    )
      throw Error("Unsupported app rendering or storage in " + full);
  }
}
console.log(
  "Verified public package boundaries for " +
    apps.length +
    " apps and the shared design system.",
);
