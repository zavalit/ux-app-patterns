import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig, runSuite } from "@ux-app-patterns/model-ujg";
import { registry } from "../fixtures/registry.ts";

const suite = fileURLToPath(new URL("../../../mesh.yaml", import.meta.url));

/** The path of the repository's suite with one text replaced. */
function changed(t: TestContext, from: string, to: string): string {
  const source = readFileSync(suite, "utf8");
  assert.ok(source.includes(from), `the suite contains ${from}`);
  const directory = mkdtempSync(join(tmpdir(), "model-ujg-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const file = join(directory, "mesh.yaml");
  writeFileSync(
    file,
    source
      .replace(from, to)
      .replaceAll(
        "./apps/",
        fileURLToPath(new URL("../../../apps/", import.meta.url)),
      ),
  );
  return file;
}

const refusedSettings = [
  ["an unknown setting", "kind: suite", "kind: suite\nworkers: 2", /workers/],
  [
    "resolver options",
    "use: demo/move-and-revisit",
    "use: demo/move-and-revisit\n          options: {}",
    /resolver\.options/,
  ],
  ["checks", "executor: web", "executor: web\n        checks: []", /checks/],
  ["an unset variable", "${HEADLESS:-true}", "${NOT_SET}", /NOT_SET/],
] as const;

for (const [what, from, to, message] of refusedSettings)
  test(`reading refuses ${what}`, (t) => {
    assert.throws(() => loadConfig(changed(t, from, to), {}), message);
  });

const refusedComponents = [
  [
    "a Scenario the model does not have",
    "scenario: urn:ux-app-patterns:file-manager:unselected-file-in-contents",
    "scenario: urn:ux-app-patterns:file-manager:other",
    /no Scenario/,
  ],
  [
    "a Scenario for a resolver that takes none",
    "use: demo/move-and-revisit",
    "use: demo/move-and-revisit\n          scenario: urn:other",
    /Scenario resolver demo/,
  ],
  [
    "an unregistered executor",
    "use: playwright",
    "use: other",
    /executor other/,
  ],
  [
    "an unknown resolver",
    "demo/move-and-revisit",
    "demo/other",
    /resolver other/,
  ],
  [
    "an unknown Journey",
    "file-manager:drive",
    "file-manager:other",
    /no Journey/,
  ],
  ["an unknown executor option", "pauseMs:", "pause:", /option pause/],
] as const;

for (const [what, from, to, message] of refusedComponents)
  test(`composing refuses ${what} before a session starts`, async (t) => {
    await assert.rejects(
      runSuite(loadConfig(changed(t, from, to), {}), registry),
      message,
    );
  });

test("values come from the environment, or from their default", () => {
  const headless = (env: NodeJS.ProcessEnv) =>
    loadConfig(suite, env).executors.get("web")?.options.headless;
  assert.equal(headless({}), "true");
  assert.equal(headless({ HEADLESS: "false" }), "false");
});
