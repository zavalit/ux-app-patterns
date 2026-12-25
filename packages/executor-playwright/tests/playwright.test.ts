import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { urlClientPlugin } from "../src/client.ts";
import {
  playwrightExecutor,
  playwrightExecutorPlugin,
  supportedPlaywrightInputModes,
} from "../src/executor.ts";
import { canonicalKey, isInterrupted, readSnapshot } from "../src/locators.ts";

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

test("playwrightExecutorPlugin validates canonical and fallback materialiser combinations fail-closed", async () => {
  const { playwrightContract } = await import("../src/index.ts");
  const client = { urlOf: () => "http://localhost:4520/" };
  const stubCanonical = {
    kind: "canonical-materialiser" as const,
    platformContract: playwrightContract,
    create: () => ({
      derive: () => ({ kind: "unknown", reason: "stub" }),
      startAfter: () => ({ kind: "document" }),
    }),
  };
  const stubFallback = {
    kind: "fallback-materialiser" as const,
    platformContract: playwrightContract,
    create: () => ({
      recover: async () => ({ kind: "none", reason: "stub" }),
    }),
  };
  assert.throws(
    () =>
      playwrightExecutorPlugin.create({
        inputMode: "keyboard",
        options: {},
        client,
        checks: [],
        fallback: { plugin: stubFallback, options: {} },
      }),
    /fallback materialiser requires a canonical materialiser/,
  );
  assert.throws(
    () =>
      playwrightExecutorPlugin.create({
        inputMode: "default",
        options: {},
        client,
        checks: [],
        canonical: { plugin: stubCanonical, options: {} },
      }),
    /does not support canonical\/fallback materialisers/,
  );
  const ok = playwrightExecutorPlugin.create({
    inputMode: "keyboard",
    options: {},
    client,
    checks: [],
    canonical: { plugin: stubCanonical, options: {} },
    fallback: { plugin: stubFallback, options: {} },
  });
  assert.equal(ok.inputMode, "keyboard");
});
