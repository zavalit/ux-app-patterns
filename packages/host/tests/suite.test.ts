// How a suite is composed from a registry, and what is refused before a session is opened.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import {
  contract,
  type Emit,
  type ExecutorCreateInput,
  type ExecutorPlugin,
  type MaterialiserPlugin,
  type Plugin,
} from "@ux-app-patterns/execution-model";
import { findingsOf, loadSuite, type Registry } from "../src/index.ts";

const modelContract = contract("test-model/v1");
const platformContract = contract("test-platform/v1");
const unused = () => Promise.reject(new Error("unused"));

const registry: Registry = {
  "test/model": {
    kind: "model",
    modelContract,
    create: () => ({
      modelContract,
      prepare: ({ select }) => [
        { entry: select, execute: unused, materialise: unused },
      ],
    }),
  },
  "test/resolver": { kind: "resolver", modelContract, create: () => ({}) },
  "test/executor": {
    kind: "executor",
    platformContract,
    supportedInputModes: ["default", "keyboard", "touch"],
    create: ({ inputMode }) => ({ inputMode, withSession: unused }),
  },
  "test/client": {
    kind: "client",
    create: () => ({ urlOf: () => "http://localhost/" }),
  },
};

const suite = `
kind: suite
model:
  use: test/model
tests:
  t:
    journeys:
      - id: j
        source: model.yamlld
        select: urn:journey
        executor: web
        resolver:
          use: test/resolver
executors:
  web:
    use: test/executor
    inputMode: default
    client:
      use: test/client
`;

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
  assert.equal(load(suite).length, 1);
  const wrong = (from: string, to: string) => () =>
    load(suite.replace(from, to));
  assert.throws(
    wrong("use: test/resolver", "use: test/none"),
    /no resolver test\/none/,
  );
  assert.throws(wrong("executor: web", "executer: web"), /executor/);
  assert.throws(wrong("kind: suite", "kind: suite\nsteps: []"), /suite\.steps/);
  assert.throws(
    wrong("use: test/resolver", "use: test/client"),
    /test\/client is a client, expected resolver/,
  );
  assert.throws(
    wrong("inputMode: default", "inputMode: voice"),
    /unsupported inputMode voice/,
  );
});

test("the values of the client reach the model that has to enter them", () => {
  const given: unknown[] = [];
  const modelPlugin: Plugin = {
    kind: "model",
    modelContract,
    create: () => ({
      modelContract,
      prepare: ({ select, transitionValues }) => {
        given.push(transitionValues);
        return [{ entry: select, execute: unused, materialise: unused }];
      },
    }),
  };
  const transitionValues = { "urn:search": { resource: "urn:term" } };
  for (const values of [{ transitionValues }, {}])
    load(suite, {
      ...registry,
      "test/model": modelPlugin,
      "test/client": {
        kind: "client",
        create: () => ({ urlOf: () => "http://localhost/", ...values }),
      },
    });
  assert.deepEqual(given, [transitionValues, undefined]);
});

test("a run says beforehand what it will take and check, and passes on who hears and who paces it", async () => {
  const passed: unknown[] = [];
  const [run] = load(
    suite
      .replace(
        "use: test/resolver",
        "use: test/resolver\n        checks: [{ id: returned, use: test/check-provider }]",
      )
      .replace(
        "inputMode: default",
        "inputMode: default\n    checks: { returned: { observer: test/observer } }",
      ),
    {
      ...registry,
      "test/model": {
        kind: "model",
        modelContract,
        create: () => ({
          modelContract,
          prepare: ({ select }) => [
            {
              entry: select,
              path: ["urn:open", "urn:close"],
              async execute(_executor, emit, pace) {
                passed.push(emit, pace);
                return "done";
              },
              async materialise(_executor, emit) {
                passed.push(emit);
                return unused();
              },
            },
          ],
        }),
      },
      "test/check-provider": {
        kind: "check-provider",
        modelContract,
        checkKind: "test/kind",
        create: () => ({}),
      },
      "test/observer": {
        kind: "observer",
        platformContract,
        checkKind: "test/kind",
        create: () => ({}),
      },
    },
  );
  assert.deepEqual(run?.path, ["urn:open", "urn:close"]);
  assert.deepEqual(run?.checks, [{ id: "returned", kind: "test/kind" }]);
  assert.deepEqual(findingsOf(run!, []), ["returned never ran"]);

  const emit: Emit = () => {};
  const pace = async () => {};
  assert.equal(await run?.execute(emit, pace), "done");
  await assert.rejects(run!.materialise(emit), /unused/);
  assert.deepEqual(passed, [emit, pace, emit]);
});

test("preflight enforces check id bindings, check kinds, observer inputMode, and platform contracts", () => {
  const provider: Plugin = {
    kind: "check-provider",
    modelContract,
    checkKind: "test/kind",
    create: () => ({ checks: () => [] }),
  };
  const observer: Plugin = {
    kind: "observer",
    platformContract,
    checkKind: "test/kind",
    requiredInputModes: ["keyboard"],
    create: () => ({
      verify: async () => ({
        checkId: "returned",
        kind: "test/kind",
        status: "passed",
      }),
    }),
  };
  const wrongKindObserver: Plugin = {
    ...observer,
    checkKind: "test/other-kind",
  };
  const wrongPlatformCanonical: Plugin = {
    kind: "materialiser",
    role: "canonical",
    platformContract: contract("other-platform/v1"),
    create: () => ({}),
  };
  const keyboardOnlyCanonical: Plugin = {
    kind: "materialiser",
    role: "canonical",
    platformContract,
    requiredInputModes: ["keyboard"],
    create: () => ({}),
  };
  const keyboardOnlyFallback: MaterialiserPlugin = {
    kind: "materialiser",
    role: "fallback",
    platformContract,
    requiredInputModes: ["keyboard"],
    create: () => ({}),
  };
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
  use: test/model
tests:
  t:
    journeys:
      - id: j
        source: model.yamlld
        select: urn:journey
        executor: web
        resolver:
          use: test/resolver
        ${opts.journeyMat ?? ""}
        checks:
          - id: returned
            use: test/check-provider
executors:
  web:
    use: test/executor
    inputMode: ${opts.inputMode ?? "keyboard"}
    ${opts.executorChecks ?? ""}
    client:
      use: test/client
`;

  // Valid keyboard + bound matching observer passes preflight.
  assert.equal(
    load(
      yamlWith({
        executorChecks:
          "checks:\n      returned:\n        observer: test/observer",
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
            "checks:\n      returned:\n        observer: test/observer",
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
            "checks:\n      returned:\n        observer: test/wrong-kind-observer",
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
            "checks:\n      returned:\n        observer: test/observer",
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
  use: test/model
tests:
  t:
    journeys:
      - id: j
        source: model.yamlld
        select: urn:journey
        executor: web
        resolver:
          use: test/resolver
        ${journeyMat}
executors:
  web:
    use: test/executor
    inputMode: ${inputMode}
    client:
      use: test/client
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

  // Canonical takes one materialiser or a list in the declared order, fallback takes one, and each only its own role.
  const received: unknown[] = [];
  const listening: Registry = {
    ...testRegistry,
    "test/executor": {
      ...(testRegistry["test/executor"] as ExecutorPlugin),
      create: (input: ExecutorCreateInput) => {
        received.push([
          input.canonical.map(({ options }) => options.at),
          input.fallback?.plugin.role,
        ]);
        return (testRegistry["test/executor"] as ExecutorPlugin).create(input);
      },
    },
  };
  const at = (n: number) =>
    `{ use: test/keyboard-canonical, options: { at: ${n} } }`;
  for (const materialisation of [
    `{ canonical: [${at(1)}, ${at(2)}], fallback: test/keyboard-fallback }`,
    `{ canonical: ${at(3)} }`,
  ])
    load(
      noCheckYaml("keyboard", `materialisation: ${materialisation}`),
      listening,
    );
  assert.deepEqual(received, [
    [[1, 2], "fallback"],
    [[3], undefined],
  ]);
  assert.throws(
    () =>
      load(
        noCheckYaml(
          "keyboard",
          "materialisation: { fallback: test/keyboard-canonical }",
        ),
        testRegistry,
      ),
    /test\/keyboard-canonical is no fallback/,
  );
});
