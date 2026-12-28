import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Locator } from "@ux-app-patterns/execution-model";
import { urlClientPlugin } from "../src/client.ts";
import {
  playwrightExecutor,
  playwrightExecutorPlugin,
  supportedPlaywrightInputModes,
} from "../src/executor.ts";
import type {
  CanonicalRequest,
  CanonicalResult,
  PlaywrightPlatform,
  RecognizedObject,
  RecognizedStructure,
} from "../src/contract.ts";
import { keyboardStepOf } from "../src/input-modes/keyboard.ts";
import { canonicalKey, isInterrupted, readSnapshot } from "../src/locators.ts";
import { canonicalOf } from "../src/materialisers.ts";
import {
  createPlaywrightStrategy,
  initialCanonicalProgression,
  type CanonicalProgression,
} from "../src/strategy.ts";

const srcDir = fileURLToPath(new URL("../src/", import.meta.url));

function tsFilesOf(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...tsFilesOf(full));
    else if (entry.name.endsWith(".ts")) result.push(full);
  }
  return result;
}

test("the url client opens the configured address and refuses anything else", () => {
  const urlOf = (options: Record<string, unknown>) =>
    urlClientPlugin.create(options).urlOf("urn:entry");
  assert.equal(urlOf({ url: "http://localhost:1" }), "http://localhost:1/");
  assert.equal(
    urlOf({ url: "http://localhost:1", path: "variant/" }),
    "http://localhost:1/variant/",
  );
  assert.throws(() => urlOf({}), /url is required/);
  assert.throws(() => urlOf({ url: "" }), /url must be a non-empty string/);
  assert.throws(
    () => urlOf({ url: "http://localhost:1", variant: "x" }),
    /unknown options variant/,
  );
});

test("the url client takes one value for each transition, a text or a resource", () => {
  const valuesOf = (transitionValues: unknown) =>
    urlClientPlugin.create({ url: "http://localhost:1", transitionValues })
      .transitionValues;
  assert.deepEqual(
    valuesOf({ "urn:search": { resource: "urn:term" }, "urn:sort": "Z–A" }),
    { "urn:search": { resource: "urn:term" }, "urn:sort": "Z–A" },
  );
  for (const given of ["Report", ["Report"], null])
    assert.throws(() => valuesOf(given), /transitionValues must be a mapping/);
  for (const value of [
    1,
    ["Report", "Notes"],
    {},
    { resource: "" },
    { resource: "urn:term", locale: "de" },
  ])
    assert.throws(
      () => valuesOf({ "urn:search": value }),
      /the value of urn:search must be a text or name one resource/,
    );
});

test("canonicalKey produces identical keys regardless of nested property order", () => {
  const first = {
    kind: "accessible",
    locator: "urn:loc",
    role: "button",
    features: { pressed: "true", expanded: "false" },
    relations: [
      {
        target: { kind: "custom", extensions: { b: 2, a: 1 }, within: [] },
        type: "owns",
      },
    ],
  };
  const second = {
    relations: [
      {
        type: "owns",
        target: { within: [], extensions: { a: 1, b: 2 }, kind: "custom" },
      },
    ],
    features: { expanded: "false", pressed: "true" },
    role: "button",
    locator: "urn:loc",
    kind: "accessible",
  };
  assert.equal(canonicalKey(first), canonicalKey(second));
});

test("readSnapshot parses role, escaped names, nested trees, and empty input", () => {
  assert.deepEqual(readSnapshot('- button "Move \\"Report.pdf\\""'), {
    role: "button",
    name: 'Move "Report.pdf"',
  });
  assert.deepEqual(readSnapshot('- complementary:\n  - tree "Folders"'), {
    role: "complementary",
    name: undefined,
  });
  assert.deepEqual(readSnapshot(""), { role: undefined, name: undefined });
});

test("isInterrupted matches browser lifecycle interruptions but not semantic errors", () => {
  assert.equal(
    isInterrupted(
      new Error(
        "Execution context was destroyed, most likely because of a navigation",
      ),
    ),
    true,
  );
  assert.equal(isInterrupted(new Error("Timeout 1000ms exceeded.")), true);
  assert.equal(
    isInterrupted(new Error("The object is not there any more")),
    false,
  );
  assert.equal(isInterrupted("not an error"), false);
});

test("executor-playwright enforces black-box execution with zero page script injection", () => {
  const forbidden = [
    /\baddInitScript\b/,
    /\b__ujg\b/,
    /\bMutationObserver\b/,
    /urn:derived:accessible-object/,
  ];
  const violations: string[] = [];
  for (const file of tsFilesOf(srcDir)) {
    const relative = path.relative(srcDir, file);
    const source = readFileSync(file, "utf8");
    for (const pattern of forbidden) {
      if (pattern.test(source))
        violations.push(`${relative} matches forbidden ${pattern}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("playwrightExecutor exposes explicit composite inputModes and rejects unknown ones", () => {
  assert.deepEqual(supportedPlaywrightInputModes, [
    "default",
    "keyboard",
    "touch",
  ]);
  const client = { urlOf: () => "http://localhost:4520/" };
  assert.equal(
    playwrightExecutor({ inputMode: "keyboard" }, client).inputMode,
    "keyboard",
  );
  assert.equal(
    playwrightExecutor({ inputMode: "touch" }, client).inputMode,
    "touch",
  );
  assert.throws(
    () =>
      playwrightExecutorPlugin.create({
        inputMode: "voice",
        options: {},
        client,
        checks: [],
      }),
    /Unsupported Playwright inputMode/,
  );
});

test("playwrightExecutorPlugin.createStrategy validates canonical and fallback combinations fail-closed", async () => {
  const { playwrightContract } = await import("../src/index.ts");
  const stubCanonical = {
    kind: "materialiser" as const,
    role: "canonical" as const,
    platformContract: playwrightContract,
    create: () => ({
      derive: () => ({ kind: "unknown", reason: "stub" }),
      startAfter: () => ({ kind: "document" }),
    }),
  };
  const stubFallback = {
    kind: "materialiser" as const,
    role: "fallback" as const,
    platformContract: playwrightContract,
    create: () => ({
      recover: async () => ({ kind: "none", reason: "stub" }),
    }),
  };
  assert.throws(
    () =>
      playwrightExecutorPlugin.createStrategy({
        inputMode: "keyboard",
        canonical: [],
      }),
    /needs a canonical materialiser/,
  );
  assert.throws(
    () =>
      playwrightExecutorPlugin.createStrategy({
        inputMode: "keyboard",
        canonical: [],
        fallback: { plugin: stubFallback, options: {} },
      }),
    /needs a canonical materialiser/,
  );
  assert.throws(
    () =>
      playwrightExecutorPlugin.createStrategy({
        inputMode: "default",
        canonical: [{ plugin: stubCanonical, options: {} }],
      }),
    /does not support canonical\/fallback materialisers/,
  );
  const strategy = playwrightExecutorPlugin.createStrategy({
    inputMode: "keyboard",
    canonical: [{ plugin: stubCanonical, options: {} }],
    fallback: { plugin: stubFallback, options: {} },
  });
  assert.equal(typeof strategy.derive, "function");
  assert.equal(typeof strategy.recover, "function");
});

test("keyboard strategy threads canonical progression and container openers as pure immutable values", async () => {
  const btnOpen: RecognizedObject = {
    key: "k/open",
    role: "button",
    name: "Open",
    focus: "stop",
  };
  const btnCancel: RecognizedObject = {
    key: "k/cancel",
    role: "button",
    name: "Cancel",
    focus: "stop",
  };
  const docSurface = {
    kind: "surface" as const,
    container: {
      key: "doc",
      role: "document",
      name: "",
      focus: "none" as const,
    },
    openers: [] as readonly RecognizedObject[],
    stops: [{ kind: "object" as const, object: btnOpen }],
  };
  const rawBase: RecognizedStructure = { surfaces: [docSurface] };
  const rawWithDialog: RecognizedStructure = {
    surfaces: [
      docSurface,
      {
        kind: "surface",
        container: {
          key: "dlg",
          role: "dialog",
          name: "Confirm",
          focus: "none",
        },
        openers: [],
        stops: [{ kind: "object", object: btnCancel }],
      },
    ],
  };

  const observedStarts: unknown[] = [];
  const observedDialogOpeners: (readonly RecognizedObject[])[] = [];
  const strategy = createPlaywrightStrategy({
    inputMode: "keyboard",
    canonical: [
      {
        startAfter(end, structure) {
          observedStarts.push(end.kind);
          if (structure.surfaces.length > 1)
            observedDialogOpeners.push(structure.surfaces[1]!.openers);
          return end.kind === "entry"
            ? { kind: "document" }
            : { kind: "object", object: btnCancel };
        },
        derive({ targetLocators }) {
          return {
            kind: "steps",
            steps: [
              {
                kind: "press",
                target: targetLocators,
                params: { key: "Enter" },
              },
            ],
          };
        },
      },
    ],
  });

  let currentPage = { structure: rawBase, target: btnOpen };
  const platform: PlaywrightPlatform = {
    inputMode: "keyboard",
    compareRecordedTarget: async () => ({ kind: "same" }),
    recognizeTarget: async () => currentPage,
  };
  const locators: readonly Locator[] = [];

  const first = await strategy.derive(
    platform,
    { locators },
    { kind: "activate" },
  );
  const firstProgression = first.progression as CanonicalProgression;
  assert.equal(firstProgression.end.kind, "interaction");
  assert.deepEqual(initialCanonicalProgression.openers, {});

  currentPage = { structure: rawWithDialog, target: btnCancel };
  const second = await strategy.derive(
    platform,
    { locators },
    { kind: "activate" },
    firstProgression,
  );
  const secondProgression = second.progression as CanonicalProgression;
  assert.deepEqual(observedStarts, ["entry", "interaction"]);
  assert.deepEqual(observedDialogOpeners, [[btnOpen]]);
  assert.deepEqual(secondProgression.openers, { dlg: [btnOpen] });
  // Previous progression value remains untouched (pure value threading).
  assert.deepEqual(firstProgression.openers, {});
});

test("a saved keyboard step is refused when it says anything that the executor does not know", () => {
  const press = (params: Record<string, unknown>) => () =>
    keyboardStepOf({ kind: "press", params });
  assert.deepEqual(press({ key: "Tab", focus: "moves" })(), {
    kind: "press",
    params: { key: "Tab", focus: "moves" },
  });
  assert.throws(press({ key: "Tab", focus: "movs" }), /Unknown focus movs/);
  assert.throws(press({ key: "Tab", focsu: "moves" }), /setting focsu/);
  assert.throws(press({ key: "Enter", focus: "at" }), /Missing target/);
  assert.throws(press({}), /Missing key/);
  const target: readonly Locator[] = [];
  const choosing = { key: "Enter", focus: "at", chooses: "Apricot" };
  const choice = { kind: "press", target, params: choosing };
  assert.deepEqual(keyboardStepOf(choice), choice);
  assert.throws(press(choosing), /Missing target that has the option/);
  for (const [wrong, reason] of [
    [{ ...choosing, chooses: 3 }, /chooses has to name an option/],
    [{ key: "Enter", chooses: "Apricot" }, /has to have the focus/],
  ] as const)
    assert.throws(() => keyboardStepOf({ ...choice, params: wrong }), reason);
  assert.throws(
    () => keyboardStepOf({ kind: "type", params: { text: "a", key: "b" } }),
    /setting key/,
  );
  assert.throws(() => keyboardStepOf({ kind: "tap" }), /Unsupported step tap/);
});

test("canonical materialisers are asked in order, and the first route wins", () => {
  const request = {} as CanonicalRequest;
  const unknown = (reason: string) => ({ kind: "unknown", reason }) as const;
  const steps = (key: string) =>
    ({
      kind: "steps",
      steps: [{ kind: "press", target: [], params: { key } }],
    }) as const;
  const startAfter = () => ({ kind: "document" }) as const;

  const canonical = (...results: readonly CanonicalResult[]) =>
    canonicalOf(
      results.map((result, index) => ({
        derive: () => result,
        ...(index === 0 && { startAfter }),
      })),
    ).derive(request);
  assert.deepEqual(canonical(steps("a"), steps("b")), steps("a"));
  assert.deepEqual(canonical(unknown("a"), steps("b")), steps("b"));
  assert.deepEqual(canonical(unknown("a"), unknown("b")), unknown("a; b"));

  // Without one source for the expected position, or with two, nothing says where a route starts.
  const derive = () => unknown("stub");
  assert.throws(() => canonicalOf([{ derive }]), /Exactly one canonical/);
  assert.throws(
    () =>
      canonicalOf([
        { derive, startAfter },
        { derive, startAfter },
      ]),
    /Exactly one canonical/,
  );
});
