import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Locator } from "@ux-app-patterns/execution-model";
import urlClient from "../src/client.ts";
import executorComponent, {
  playwrightExecutor,
  supportedPlaywrightInputModes,
} from "../src/executor.ts";
import { keyboardStepOf } from "../src/input-modes/keyboard.ts";
import { canonicalKey, isInterrupted, readSnapshot } from "../src/locators.ts";
import { defaultPlaywrightStrategy } from "../src/strategy.ts";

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

test("the url client opens the configured or the provided address and refuses anything else", () => {
  const urlOf = (
    options: Record<string, unknown>,
    inputs: Record<string, unknown> = {},
  ) => urlClient.create({ options, inputs }).urlOf();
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

  assert.equal(
    urlOf({ path: "variant/" }, { application: { url: "http://localhost:2" } }),
    "http://localhost:2/variant/",
  );
  for (const application of [
    undefined,
    null,
    "http://localhost:2",
    ["http://localhost:2"],
    {},
    { url: "" },
    { url: 2 },
    { url: "localhost" },
  ])
    assert.throws(
      () => urlOf({}, { application }),
      /the input application must be a mapping with a valid url/,
    );
  assert.throws(
    () => urlOf({}, { app: { url: "http://localhost:2" } }),
    /unknown inputs app/,
  );
  assert.throws(
    () =>
      urlOf(
        { url: "http://localhost:1" },
        { application: { url: "http://localhost:2" } },
      ),
    /not both/,
  );
});

test("the url client takes one value for each transition, a text or a resource", () => {
  const valuesOf = (transitionValues: unknown) =>
    urlClient.create({
      options: { url: "http://localhost:1", transitionValues },
      inputs: {},
    }).transitionValues;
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

test("executor-playwright enforces black-box execution and knows nothing of canonical or fallback materialisers", () => {
  const forbidden = [
    /\baddInitScript\b/,
    /\b__ujg\b/,
    /\bMutationObserver\b/,
    /urn:derived:accessible-object/,
    /\b(?:canonical|fallback|Materialiser)\b/i,
  ];
  const violations: string[] = [];
  for (const file of tsFilesOf(srcDir)) {
    const relative = path.relative(srcDir, file);
    const source = readFileSync(file, "utf8");
    for (const pattern of forbidden) {
      // Allow the locator memoization helper name `canonicalKey`.
      const cleaned = source.replace(/\bcanonicalKey\b/g, "");
      if (pattern.test(cleaned))
        violations.push(`${relative} matches forbidden ${pattern}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("playwrightExecutor exposes explicit composite inputModes and rejects unknown ones or invalid trace config", async () => {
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
      executorComponent.create({
        inputMode: "voice",
        options: {},
        client,
        checks: [],
      }),
    /Unsupported Playwright inputMode/,
  );
  assert.throws(
    () =>
      executorComponent.create({
        inputMode: "default",
        options: { trace: "yes" },
        client,
        checks: [],
      }),
    /trace must be a boolean/,
  );
  const traced = playwrightExecutor(
    { inputMode: "default", trace: true },
    client,
  );
  await assert.rejects(
    traced.withSession("urn:entry", async () => "unused"),
    /Playwright tracing is enabled, but no artifacts directory was provided/,
  );
});

test("defaultPlaywrightStrategy covers default and touch directly and leaves keyboard to external strategies", async () => {
  const locators: readonly Locator[] = [
    { kind: "custom", locator: "urn:btn", extensions: {}, within: [] },
  ];
  const pointer = defaultPlaywrightStrategy("default");
  assert.ok(pointer);
  assert.deepEqual(
    await pointer.derive(
      { inputMode: "default", isHovered: async () => false },
      { locators },
      { kind: "activate" },
    ),
    {
      steps: [
        { kind: "pointAt", target: locators },
        { kind: "activate", target: locators },
      ],
    },
  );
  assert.deepEqual(
    await pointer.derive(
      { inputMode: "default", isHovered: async () => true },
      { locators },
      { kind: "activate" },
    ),
    { steps: [{ kind: "activate", target: locators }] },
  );

  const touch = defaultPlaywrightStrategy("touch");
  assert.ok(touch);
  assert.deepEqual(
    await touch.derive(
      { inputMode: "touch" },
      { locators },
      { kind: "activate" },
    ),
    { steps: [{ kind: "tap", target: locators }] },
  );

  assert.equal(defaultPlaywrightStrategy("keyboard"), undefined);
  assert.throws(
    () => defaultPlaywrightStrategy("voice"),
    /Unsupported Playwright inputMode/,
  );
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
