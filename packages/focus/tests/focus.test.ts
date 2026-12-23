import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Locator } from "@ux-app-patterns/execution-model";
import {
  playwrightContract,
  type ElementSelectorRelation,
  type KeyboardProbe,
  type PlaywrightPlatform,
  type RecognizedObject,
  type RecognizedStructure,
} from "@ux-app-patterns/executor-playwright/contract";
import { loadModel, type Step } from "@ux-app-patterns/model-ujg";
import { focusRestoreCheckKind } from "../src/index.ts";
import {
  discoverInvocationCases,
  focusInvocationsResolverPlugin,
} from "../src/invocations.ts";
import {
  focusFallbackMaterialiser,
  materialisationFallbackPlugin,
} from "../src/materialisation-fallback.ts";
import {
  navigationTreeMaterialiser,
  navigationTreeMaterialiserPlugin,
} from "../src/navigation-tree.ts";
import {
  focusRestoreObserver,
  focusRestoreObserverPlugin,
} from "../src/observer.ts";
import {
  focusRestoreCheckPlugin,
  focusRestoreCheckProvider,
} from "../src/restore.ts";

const files = "urn:ux-app-patterns:file-manager:";
const fileManager = loadModel(
  fileURLToPath(
    new URL("../../../apps/file-manager/model/model.yamlld", import.meta.url),
  ),
);

test("focus/invocations discovers every InvokingTransition -> exit return case on file-manager:drive", () => {
  const cases = discoverInvocationCases(fileManager, `${files}drive`);
  const ids = cases.map(({ caseId }) => caseId);
  assert.equal(ids.length, 9);
  assert.ok(ids.includes(`${files}invoke-create -> ${files}cancel-create`));
  assert.ok(
    ids.includes(`${files}invoke-create-top -> ${files}cancel-create-top`),
  );
  assert.ok(
    ids.includes(
      `${files}invoke-folder-chooser -> ${files}cancel-folder-chooser`,
    ),
  );
  assert.ok(ids.includes(`${files}move-selected -> ${files}cancel-move`));
  assert.ok(ids.includes(`${files}invoke-details -> ${files}close-details`));

  assert.throws(
    () =>
      focusInvocationsResolverPlugin.create(
        fileManager,
        { witness: "shortest" },
        `${files}drive`,
      ),
    /unknown options witness/,
  );
});

test("focus/restore pairs invocation returns with invoking steps, skips gone sources, and fails closed if unmatched", () => {
  const makeStep = (overrides: Partial<Step>): Step => ({
    stepIndex: 0,
    took: `${files}invoke-create`,
    conditions: [],
    outcome: "entered",
    destination: { kind: "stay", id: "o2", vertex: `${files}folder-name` },
    entered: [],
    ...overrides,
  });

  const steps: Step[] = [
    makeStep({ stepIndex: 0, took: `${files}invoke-create` }),
    makeStep({
      stepIndex: 1,
      took: `${files}cancel-create`,
      outcome: "resumed",
      invocationReturn: {
        invocation: `${files}invoke-create`,
        source: "o1",
        exit: `${files}create-cancelled`,
        invokingStepIndex: 0,
        sourceCurrent: true,
      },
    }),
  ];

  assert.deepEqual(focusRestoreCheckProvider.checks(steps, fileManager), [
    {
      kind: focusRestoreCheckKind,
      atStep: 1,
      targetStep: 0,
      label: "Focus returns after cancel-create to invoke-create",
    },
  ]);

  // Gone resumed source emits no check.
  const goneSteps: Step[] = [
    steps[0]!,
    makeStep({
      ...steps[1]!,
      invocationReturn: {
        ...steps[1]!.invocationReturn!,
        sourceCurrent: false,
      },
    }),
  ];
  assert.deepEqual(
    focusRestoreCheckProvider.checks(goneSteps, fileManager),
    [],
  );

  // Unmatched invoking step fails closed.
  assert.throws(
    () => focusRestoreCheckProvider.checks([steps[1]!], fileManager),
    /has no matching invoking step/,
  );

  assert.throws(
    () => focusRestoreCheckPlugin.create({ extra: true }),
    /unknown options extra/,
  );
});

test("focus/observer requires keyboard inputMode and checks :focus via PlaywrightPlatform.compareRecordedTarget", async () => {
  assert.equal(
    focusRestoreObserverPlugin.platformContract.id,
    playwrightContract.id,
  );
  assert.deepEqual(focusRestoreObserverPlugin.requiredInputModes, ["keyboard"]);
  assert.equal(focusRestoreObserverPlugin.checkKind, focusRestoreCheckKind);

  const calls: Array<{ stepIndex: number; selector: string }> = [];
  const platformWith = (
    relation: ElementSelectorRelation,
  ): PlaywrightPlatform => ({
    inputMode: "keyboard",
    async compareRecordedTarget(stepIndex, selector) {
      calls.push({ stepIndex, selector });
      return relation;
    },
  });

  const validCheck = {
    id: "focus-restore",
    binding: "focus-restore",
    kind: focusRestoreCheckKind,
    atStep: 1,
    targetStep: 0,
    label: "Cancel dialog",
  };

  assert.deepEqual(
    await focusRestoreObserver.verify(
      validCheck,
      platformWith({ kind: "same" }),
    ),
    {
      checkId: "focus-restore",
      kind: focusRestoreCheckKind,
      status: "passed",
    },
  );
  assert.deepEqual(calls, [{ stepIndex: 0, selector: ":focus" }]);

  assert.deepEqual(
    await focusRestoreObserver.verify(
      validCheck,
      platformWith({ kind: "contains" }),
    ),
    {
      checkId: "focus-restore",
      kind: focusRestoreCheckKind,
      status: "passed",
    },
  );

  const notFocused = await focusRestoreObserver.verify(
    validCheck,
    platformWith({ kind: "other", matched: { role: "button", name: "Other" } }),
  );
  assert.equal(notFocused.status, "failed");
  assert.match(notFocused.message ?? "", /button "Other"/);

  const noFocus = await focusRestoreObserver.verify(
    validCheck,
    platformWith({ kind: "none" }),
  );
  assert.equal(noFocus.status, "failed");
  assert.match(noFocus.message ?? "", /no element is focused/);

  const disconnected = await focusRestoreObserver.verify(
    validCheck,
    platformWith({ kind: "disconnected" }),
  );
  assert.equal(disconnected.status, "failed");
  assert.match(disconnected.message ?? "", /no longer connected/);

  const unknown = await focusRestoreObserver.verify(
    validCheck,
    platformWith({ kind: "unknown", reason: "step not tracked" }),
  );
  assert.equal(unknown.status, "failed");
  assert.match(unknown.message ?? "", /step not tracked/);

  const missingTarget = await focusRestoreObserver.verify(
    {
      id: "focus-restore",
      binding: "focus-restore",
      kind: focusRestoreCheckKind,
      atStep: 1,
    },
    platformWith({ kind: "same" }),
  );
  assert.equal(missingTarget.status, "failed");
  assert.match(missingTarget.message ?? "", /explicit targetStep/);
});

test("focus/navigation-tree derives minimal-targeting canonical steps purely from RecognizedStructure and ExpectedStart", () => {
  assert.equal(
    navigationTreeMaterialiserPlugin.platformContract.id,
    playwrightContract.id,
  );
  assert.deepEqual(navigationTreeMaterialiserPlugin.requiredInputModes, [
    "keyboard",
  ]);
  assert.throws(
    () => navigationTreeMaterialiserPlugin.create({ extra: true }),
    /unknown options extra/,
  );

  const btnA: RecognizedObject = {
    key: "k1",
    role: "button",
    name: "First",
    focus: "stop",
  };
  const btnB: RecognizedObject = {
    key: "k2",
    role: "button",
    name: "Second",
    focus: "stop",
  };
  const tab1: RecognizedObject = {
    key: "t1",
    role: "tab",
    name: "One",
    focus: "stop",
  };
  const tab2: RecognizedObject = {
    key: "t2",
    role: "tab",
    name: "Two",
    focus: "programmatic",
  };
  const structure: RecognizedStructure = {
    surfaces: [
      {
        kind: "surface",
        container: { key: "doc", role: "document", name: "", focus: "none" },
        openers: [],
        stops: [
          { kind: "object", object: btnA },
          { kind: "object", object: btnB },
          {
            kind: "widget",
            container: {
              key: "tl",
              role: "tablist",
              name: "Views",
              focus: "none",
            },
            items: [tab1, tab2],
            current: "t1",
            openers: [],
          },
        ],
      },
    ],
  };
  const loc = (id: string, name: string): readonly Locator[] => [
    {
      kind: "accessible",
      locator: `urn:${id}`,
      role: "button",
      name,
      features: {},
      relations: [],
      within: [],
    },
  ];

  const canonical = navigationTreeMaterialiser;
  const entryStart = canonical.startAfter({ kind: "entry" }, structure);
  assert.deepEqual(entryStart, { kind: "document" });

  // Reaching btnB from document requires 2 nextStop moves; only the final MoveStep carries target.
  const toB = canonical.derive({
    inputMode: "keyboard",
    target: btnB,
    targetLocators: loc("b", "Second"),
    intent: { kind: "activate" },
    start: entryStart,
    structure,
  });
  assert.equal(toB.kind, "steps");
  assert.deepEqual(toB.steps, [
    { kind: "MoveStep", params: { moveKind: "nextStop" } },
    {
      kind: "MoveStep",
      params: { moveKind: "nextStop" },
      target: loc("b", "Second"),
    },
    { kind: "ActivationStep" },
  ]);

  // Moving from btnB into composite widget item tab2 takes 1 nextStop + 1 nextItem.
  const toTab2 = canonical.derive({
    inputMode: "keyboard",
    target: tab2,
    targetLocators: loc("t2", "Two"),
    intent: { kind: "activate" },
    start: { kind: "object", object: btnB },
    structure,
  });
  assert.equal(toTab2.kind, "steps");
  assert.deepEqual(toTab2.steps, [
    { kind: "MoveStep", params: { moveKind: "nextStop" } },
    {
      kind: "MoveStep",
      params: { moveKind: "nextItem" },
      target: loc("t2", "Two"),
    },
    { kind: "ActivationStep" },
  ]);

  // 0 moves attaches target directly to ActivationStep.
  const alreadyAtA = canonical.derive({
    inputMode: "keyboard",
    target: btnA,
    targetLocators: loc("a", "First"),
    intent: { kind: "activate" },
    start: { kind: "object", object: btnA },
    structure,
  });
  assert.equal(alreadyAtA.kind, "steps");
  assert.deepEqual(alreadyAtA.steps, [
    { kind: "ActivationStep", target: loc("a", "First") },
  ]);

  // Modal surface opening and closing updates startAfter purely from structure + openers.
  const cancelBtn: RecognizedObject = {
    key: "cancel",
    role: "button",
    name: "Cancel",
    focus: "stop",
  };
  const modalStructure: RecognizedStructure = {
    surfaces: [
      structure.surfaces[0],
      {
        kind: "surface",
        container: {
          key: "dlg",
          role: "dialog",
          name: "Confirm",
          focus: "none",
        },
        openers: [btnA],
        stops: [{ kind: "object", object: cancelBtn }],
      },
    ],
  };
  assert.deepEqual(
    canonical.startAfter(
      { kind: "interaction", target: btnA, before: structure },
      modalStructure,
    ),
    { kind: "object", object: cancelBtn },
  );
  assert.deepEqual(
    canonical.startAfter(
      { kind: "interaction", target: cancelBtn, before: modalStructure },
      structure,
    ),
    { kind: "object", object: btnA },
  );
});

test("focus/materialisation-fallback recovers via bounded KeyboardProbe and fails closed when no focus is observed", async () => {
  assert.equal(
    materialisationFallbackPlugin.platformContract.id,
    playwrightContract.id,
  );
  assert.deepEqual(materialisationFallbackPlugin.requiredInputModes, [
    "keyboard",
  ]);
  assert.throws(
    () => materialisationFallbackPlugin.create({ extra: 1 }),
    /unknown options extra/,
  );

  const btnA: RecognizedObject = {
    key: "a",
    role: "button",
    name: "Open",
    focus: "stop",
  };
  const btnB: RecognizedObject = {
    key: "b",
    role: "button",
    name: "Other",
    focus: "stop",
  };
  const structure: RecognizedStructure = {
    surfaces: [
      {
        kind: "surface",
        container: { key: "doc", role: "document", name: "", focus: "none" },
        openers: [],
        stops: [
          { kind: "object", object: btnA },
          { kind: "object", object: btnB },
        ],
      },
    ],
  };
  const locators: readonly Locator[] = [
    {
      kind: "accessible",
      locator: "urn:open",
      role: "button",
      name: "Open",
      features: {},
      relations: [],
      within: [],
    },
  ];
  const probeCalls: string[] = [];
  const probe: KeyboardProbe = {
    async explore({ fromKey }) {
      probeCalls.push(fromKey);
      return { kind: "moves", moveKinds: ["nextStop", "nextStop"] };
    },
  };

  // Without observedPosition, fails closed without probing.
  const noFocus = await focusFallbackMaterialiser.recover({
    inputMode: "keyboard",
    target: btnA,
    targetLocators: locators,
    intent: { kind: "activate" },
    structure,
    probe,
  });
  assert.equal(noFocus.kind, "none");
  assert.equal(probeCalls.length, 0);

  // With observedPosition != target, probes and builds minimal-targeting steps.
  const recovered = await focusFallbackMaterialiser.recover({
    inputMode: "keyboard",
    target: btnA,
    targetLocators: locators,
    intent: { kind: "activate" },
    structure,
    observedPosition: btnB,
    probe,
  });
  assert.deepEqual(probeCalls, ["b"]);
  assert.equal(recovered.kind, "steps");
  assert.deepEqual(recovered.steps, [
    { kind: "MoveStep", params: { moveKind: "nextStop" } },
    { kind: "MoveStep", params: { moveKind: "nextStop" }, target: locators },
    { kind: "ActivationStep" },
  ]);

  // Already at target yields 0 moves with target attached to ActivationStep.
  const direct = await focusFallbackMaterialiser.recover({
    inputMode: "keyboard",
    target: btnA,
    targetLocators: locators,
    intent: { kind: "activate" },
    structure,
    observedPosition: btnA,
    probe,
  });
  assert.equal(direct.kind, "steps");
  assert.deepEqual(direct.steps, [
    { kind: "ActivationStep", target: locators },
  ]);
});
