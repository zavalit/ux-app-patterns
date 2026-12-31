import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Locator } from "@ux-app-patterns/execution-model";
import { contextOptionsOf, environmentOf } from "../src/browser.ts";
import urlClient from "../src/client.ts";
import executorComponent, {
  playwrightExecutor,
  supportedPlaywrightInputModes,
} from "../src/executor.ts";
import { keyboardStepOf } from "../src/input-modes/keyboard.ts";
import { canonicalKey, isInterrupted, readSnapshot } from "../src/locators.ts";
import { defaultPlaywrightStrategy } from "../src/strategy.ts";
import {
  defaultReadTimeouts,
  defaultTimeoutMs,
  readTimeoutsOf,
  timeoutOf,
} from "../src/timeouts.ts";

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

test("the url client passes on the proxy of an application and refuses one that it would not use as stated", () => {
  const url = "https://www.app.example/";
  const publicKey = `${"A".repeat(43)}=`;
  const proxyOf = (proxy: unknown) =>
    urlClient.create({ options: {}, inputs: { application: { url, proxy } } })
      .proxy;
  const server = "http://127.0.0.1:8080";
  assert.deepEqual(proxyOf({ server }), { server });
  assert.deepEqual(proxyOf({ server, publicKey }), { server, publicKey });
  assert.equal(
    "proxy" in urlClient.create({ options: { url }, inputs: {} }),
    false,
  );
  for (const proxy of [null, server, [server]])
    assert.throws(() => proxyOf(proxy), /proxy of the application must be/);
  for (const other of [
    undefined,
    "127.0.0.1:8080",
    "https://127.0.0.1:8080",
    `${server}/path`,
    "http://user:secret@127.0.0.1:8080",
  ])
    assert.throws(() => proxyOf({ server: other }), /form http:\/\/host:port/);
  // A comma would name a second key.
  for (const other of [null, "", "A".repeat(44), `${publicKey},${publicKey}`])
    assert.throws(
      () => proxyOf({ server, publicKey: other }),
      /publicKey of the proxy must be/,
    );
  assert.throws(
    () => proxyOf({ server, publickey: publicKey }),
    /unknown properties of the proxy publickey/,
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
      }),
    /Unsupported Playwright inputMode/,
  );
  assert.throws(
    () =>
      executorComponent.create({
        inputMode: "default",
        options: { trace: "yes" },
      }),
    /trace must be a boolean/,
  );
  const refused: readonly (readonly [Record<string, unknown>, RegExp])[] = [
    [{ phone: "upright" }, /phone must be portrait or landscape/],
    [{ viewport: { width: 1120 } }, /viewport must state width and height/],
    [{ viewport: { width: 0, height: 861 } }, /viewport must state width/],
    [{ deviceScaleFactor: 0 }, /deviceScaleFactor must be a number above 0/],
    [{ locale: "german_DE" }, /Unknown locale german_DE/],
    [{ locale: 1 }, /locale must be a text/],
    [{ timezone: "Berlin" }, /Unknown timezone Berlin/],
    [{ timeoutMs: "5s" }, /timeoutMs must be a whole number/],
    [{ timeoutMs: 0 }, /timeoutMs must be a whole number/],
    [{ readTimeoutsMs: 500 }, /readTimeoutsMs must be a mapping/],
    [{ readTimeoutsMs: { pages: 500 } }, /Unknown readTimeoutsMs pages/],
    [{ readTimeoutsMs: { page: 0 } }, /readTimeoutsMs.page must be a whole/],
  ];
  for (const [options, reason] of refused)
    assert.throws(
      () =>
        executorComponent.create({
          inputMode: "default",
          options,
        }),
      reason,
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

test("a suite can state everything about the browser, and only a phone has defaults of its own", () => {
  const contextOf = (options: Record<string, unknown>) =>
    contextOptionsOf(environmentOf(options));
  assert.deepEqual(contextOf({}), {});
  const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
  assert.deepEqual(contextOf({ phone: "landscape" }), {
    ...phone,
    viewport: { width: 844, height: 390 },
  });
  const viewport = { width: 360, height: 640 };
  assert.deepEqual(contextOf({ phone: "portrait", viewport }), {
    ...phone,
    viewport,
  });
  const stated = { viewport, deviceScaleFactor: 3, locale: "pt-BR" };
  assert.deepEqual(contextOf({ ...stated, timezone: "America/Bahia" }), {
    ...stated,
    timezoneId: "America/Bahia",
  });
});

test("a suite can state each timeout by itself", () => {
  assert.equal(timeoutOf(undefined), defaultTimeoutMs);
  assert.equal(timeoutOf(30000), 30000);
  assert.deepEqual(readTimeoutsOf(undefined), defaultReadTimeouts);
  assert.deepEqual(readTimeoutsOf({ match: 3000 }), {
    ...defaultReadTimeouts,
    match: 3000,
  });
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
