import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { contract, type Plugin } from "@ux-app-patterns/execution-model";
import { playwrightContract } from "@ux-app-patterns/executor-playwright";
import { ujgModelContract } from "@ux-app-patterns/model-ujg";
import { registry } from "../fixtures/registry.ts";
import { loadSuite, type Registry } from "../src/index.ts";
import { pathOf } from "./support.ts";

const suite = readFileSync(
  pathOf("../../../apps/file-manager/mesh.yaml"),
  "utf8",
).replaceAll("./model", pathOf("../../../apps/file-manager/model"));

function load(text: string, customRegistry: Registry = registry) {
  const directory = mkdtempSync(join(tmpdir(), "host-suite-"));
  try {
    const file = join(directory, "mesh.yaml");
    writeFileSync(file, text);
    return loadSuite(file, customRegistry);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

test("a suite names its components directly in place, and a wrong name or setting fails closed", () => {
  assert.equal(load(suite).length, 12);
  const wrong = (from: string, to: string) => () =>
    load(suite.replace(from, to));
  assert.throws(
    wrong("file-manager/rearrange", "file-manager/none"),
    /no resolver file-manager\/none/,
  );
  assert.throws(
    wrong("executor: web-default", "executer: web-default"),
    /executor/,
  );
  assert.throws(wrong("kind: suite", "kind: suite\nsteps: []"), /suite\.steps/);
  assert.throws(wrong("unselected-file-in-contents", "x"), /no Scenario/);
  assert.throws(
    wrong("inputMode: default", "inputMode: voice"),
    /unsupported inputMode voice/,
  );
});

test("preflight enforces check id bindings, check kinds, observer inputMode, and platform contracts", () => {
  const provider: Plugin = {
    kind: "check-provider",
    modelContract: ujgModelContract,
    checkKind: "@ux-app-patterns/focus/restore",
    create: () => ({ checks: () => [] }),
  };
  const observer: Plugin = {
    kind: "observer",
    platformContract: playwrightContract,
    checkKind: "@ux-app-patterns/focus/restore",
    requiredInputModes: ["keyboard"],
    create: () => ({
      verify: async () => ({
        checkId: "focus-restore",
        kind: "@ux-app-patterns/focus/restore",
        status: "passed",
      }),
    }),
  };
  const wrongKindObserver: Plugin = {
    ...observer,
    checkKind: "@ux-app-patterns/other/check",
  };
  const wrongPlatformCanonical: Plugin = {
    kind: "canonical-materialiser",
    platformContract: contract("other-platform/v1"),
    create: () => ({}),
  };
  const keyboardOnlyCanonical: Plugin = {
    kind: "canonical-materialiser",
    platformContract: playwrightContract,
    requiredInputModes: ["keyboard"],
    create: () => ({}),
  };
  const keyboardOnlyFallback: Plugin = {
    kind: "fallback-materialiser",
    platformContract: playwrightContract,
    requiredInputModes: ["keyboard"],
    create: () => ({}),
  };
  const baseSource = pathOf("../../../apps/file-manager/model/model.yamlld");
  const testRegistry: Registry = {
    ...registry,
    "test/check-provider": provider,
    "test/observer": observer,
    "test/wrong-kind-observer": wrongKindObserver,
    "test/wrong-canonical": wrongPlatformCanonical,
    "test/keyboard-canonical": keyboardOnlyCanonical,
    "test/keyboard-fallback": keyboardOnlyFallback,
  };

  const yamlWith = (opts: {
    inputMode?: string;
    executorChecks?: string;
    journeyMat?: string;
  }) => `
kind: suite
model:
  use: "@ux-app-patterns/model-ujg"
tests:
  t:
    journeys:
      - id: j
        source: ${baseSource}
        select: urn:ux-app-patterns:file-manager:drive
        executor: web
        resolver:
          use: file-manager/cancel-neighbor-move
        ${opts.journeyMat ?? ""}
        checks:
          - id: focus-restore
            use: test/check-provider
executors:
  web:
    use: "@ux-app-patterns/executor-playwright"
    inputMode: ${opts.inputMode ?? "keyboard"}
    ${opts.executorChecks ?? ""}
    client:
      use: file-manager-client
      options:
        baseURL: http://localhost:4520/
`;

  // Valid keyboard + bound matching observer passes preflight.
  assert.equal(
    load(
      yamlWith({
        executorChecks:
          "checks:\n      focus-restore:\n        observer: test/observer",
      }),
      testRegistry,
    ).length,
    1,
  );

  // Unbound check id on executor fails closed.
  assert.throws(
    () => load(yamlWith({}), testRegistry),
    /binds no observer for it/,
  );

  // Observer incompatible with executor inputMode fails closed.
  assert.throws(
    () =>
      load(
        yamlWith({
          inputMode: "default",
          executorChecks:
            "checks:\n      focus-restore:\n        observer: test/observer",
        }),
        testRegistry,
      ),
    /requires inputMode keyboard, got default/,
  );

  // Mismatched checkKind fails closed.
  assert.throws(
    () =>
      load(
        yamlWith({
          executorChecks:
            "checks:\n      focus-restore:\n        observer: test/wrong-kind-observer",
        }),
        testRegistry,
      ),
    /does not match observer kind/,
  );

  // Mismatched platformContract on journey materialisation fails closed.
  assert.throws(
    () =>
      load(
        yamlWith({
          executorChecks:
            "checks:\n      focus-restore:\n        observer: test/observer",
          journeyMat:
            "materialisation:\n          canonical: test/wrong-canonical",
        }),
        testRegistry,
      ),
    /incompatible with executor web/,
  );

  // Materialisers with requiredInputModes fail closed on incompatible executors.
  const noCheckYaml = (inputMode: string, journeyMat: string) => `
kind: suite
model:
  use: "@ux-app-patterns/model-ujg"
tests:
  t:
    journeys:
      - id: j
        source: ${baseSource}
        select: urn:ux-app-patterns:file-manager:drive
        executor: web
        resolver:
          use: file-manager/cancel-neighbor-move
        ${journeyMat}
executors:
  web:
    use: "@ux-app-patterns/executor-playwright"
    inputMode: ${inputMode}
    client:
      use: file-manager-client
      options:
        baseURL: http://localhost:4520/
`;
  assert.throws(
    () =>
      load(
        noCheckYaml(
          "default",
          "materialisation:\n          canonical: test/keyboard-canonical",
        ),
        testRegistry,
      ),
    /canonical test\/keyboard-canonical requires inputMode keyboard, got default/,
  );
  assert.throws(
    () =>
      load(
        noCheckYaml(
          "touch",
          "materialisation:\n          fallback: test/keyboard-fallback",
        ),
        testRegistry,
      ),
    /fallback test\/keyboard-fallback requires inputMode keyboard, got touch/,
  );
});
