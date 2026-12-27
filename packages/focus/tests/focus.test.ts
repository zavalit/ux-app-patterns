import assert from "node:assert/strict";
import test from "node:test";
import type { Locator } from "@ux-app-patterns/execution-model";
import {
  playwrightContract,
  type ElementSelectorRelation,
  type KeyboardProbe,
  type PlaywrightPlatform,
  type CanonicalRequest,
  type RecognizedObject,
  type RecognizedStop,
  type RecognizedStructure,
} from "@ux-app-patterns/executor-playwright/contract";
import type { Model, Node, Step } from "@ux-app-patterns/model-ujg";
import { focusRestoreCheckKind } from "../src/index.ts";
import { shortcuts, shortcutsPlugin } from "../src/shortcuts.ts";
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

const files = "urn:test:";
const model: Model = { nodes: new Map() };

test("focus/invocations takes no options", () => {
  assert.throws(
    () =>
      focusInvocationsResolverPlugin.create(
        model,
        { witness: "shortest" },
        `${files}journey`,
      ),
    /unknown options witness/,
  );
});

test("focus/invocations finds a return for each of two openers of one dialog, and knows its path beforehand", () => {
  const nodes: readonly Node[] = [
    {
      id: "app",
      type: "Journey",
      entries: ["entry-app"],
      defaultEntry: "entry-app",
      states: ["settings"],
    },
    { id: "entry-app", type: "JourneyEntry", state: "settings" },
    {
      id: "settings",
      type: "State",
      toEntryTransitions: ["open-from-toolbar", "open-from-menu"],
    },
    {
      id: "open-from-toolbar",
      type: "InvokingTransition",
      toEntry: "entry-dialog",
    },
    {
      id: "open-from-menu",
      type: "InvokingTransition",
      toEntry: "entry-dialog",
    },
    {
      id: "dialog",
      type: "Journey",
      entries: ["entry-dialog"],
      defaultEntry: "entry-dialog",
      states: ["confirm"],
      transitions: ["cancel"],
    },
    { id: "entry-dialog", type: "JourneyEntry", state: "confirm" },
    { id: "confirm", type: "State" },
    { id: "cancel", type: "Transition", from: "confirm", to: "cancelled" },
    { id: "cancelled", type: "JourneyExit" },
  ];
  assert.deepEqual(
    discoverInvocationCases(
      { nodes: new Map(nodes.map((node) => [node.id, node])) },
      "app",
    ).map(({ caseId, path }) => [caseId, path]),
    [
      ["open-from-menu -> cancel", ["open-from-menu", "cancel"]],
      ["open-from-toolbar -> cancel", ["open-from-toolbar", "cancel"]],
    ],
  );
});

test("focus/invocations finds a dialog that only a member or only an empty collection offers", () => {
  const journey = (id: string, state: string): readonly Node[] => [
    {
      id,
      type: "Journey",
      entries: [`entry-${id}`],
      defaultEntry: `entry-${id}`,
      states: [state],
      transitions: ["cancel"],
    },
    { id: `entry-${id}`, type: "JourneyEntry", state },
  ];
  const nodes: readonly Node[] = [
    ...journey("app", "rows"),
    {
      id: "rows",
      type: "StateCollection",
      memberState: ["row"],
      emptyState: "no-rows",
    },
    { id: "row", type: "State", toEntryTransitions: ["rename"] },
    { id: "no-rows", type: "State", toEntryTransitions: ["create-first"] },
    { id: "create-first", type: "InvokingTransition", toEntry: "entry-dialog" },
    { id: "rename", type: "InvokingTransition", toEntry: "entry-dialog" },
    ...journey("dialog", "confirm"),
    { id: "confirm", type: "State" },
    { id: "cancel", type: "Transition", from: "confirm", to: "cancelled" },
    { id: "cancelled", type: "JourneyExit" },
  ];
  assert.deepEqual(
    discoverInvocationCases(
      { nodes: new Map(nodes.map((node) => [node.id, node])) },
      "app",
    ).map(({ caseId, path }) => [caseId, path]),
    [
      ["create-first -> cancel", ["create-first", "cancel"]],
      // Whether the member still has to be chosen, only a page can tell.
      ["rename -> cancel", ["rename", "cancel"]],
    ],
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

  assert.deepEqual(focusRestoreCheckProvider.checks(steps, model), [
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
  assert.deepEqual(focusRestoreCheckProvider.checks(goneSteps, model), []);

  // Unmatched invoking step fails closed.
  assert.throws(
    () => focusRestoreCheckProvider.checks([steps[1]!], model),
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

  // Reaching btnB from document takes Tab twice; only the last one carries target.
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
    { kind: "press", params: { key: "Tab", focus: "moves" } },
    {
      kind: "press",
      params: { key: "Tab", focus: "moves" },
      target: loc("b", "Second"),
    },
    { kind: "press", params: { key: "Enter" } },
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
    { kind: "press", params: { key: "Tab", focus: "moves" } },
    {
      kind: "press",
      params: { key: "ArrowDown", focus: "moves" },
      target: loc("t2", "Two"),
    },
    { kind: "press", params: { key: "Enter" } },
  ]);

  // Without a move, the activation names the target.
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
    {
      kind: "press",
      params: { key: "Enter", focus: "at" },
      target: loc("a", "First"),
    },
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

test("focus/navigation-tree chooses an option so that the page is told of one choice only", () => {
  const names = ["All", "Alpha", "Apple", "Apricot", "Éclair", "Z–A", "Zoo"];
  const targetLocators: readonly Locator[] = [
    { kind: "custom", locator: "urn:fruit", extensions: {}, within: [] },
  ];
  const choose = (
    value: string,
    chosen: string,
    shown = names,
    disabled: readonly string[] = [],
  ) => {
    const select: RecognizedObject = {
      key: "select",
      role: "combobox",
      name: "Fruit",
      focus: "stop",
      options: shown.map((name) => ({
        name,
        chosen: name === chosen,
        disabled: disabled.includes(name),
      })),
    };
    const result = navigationTreeMaterialiser.derive({
      inputMode: "keyboard",
      target: select,
      targetLocators,
      intent: { kind: "mutate", value },
      start: { kind: "object", object: select },
      structure: {
        surfaces: [
          {
            kind: "surface",
            container: {
              key: "doc",
              role: "document",
              name: "",
              focus: "none",
            },
            openers: [],
            stops: [{ kind: "object", object: select }],
          },
        ],
      },
    });
    if (result.kind === "unknown") return result.reason;
    // Every key goes to the select, and the last one says what it has to choose.
    for (const { target, params } of result.steps) {
      assert.equal(target, targetLocators);
      assert.equal("focus" in params && params.focus, "at");
    }
    const chooses = result.steps.map(
      ({ params }) => "chooses" in params && params.chooses,
    );
    assert.deepEqual(
      chooses,
      result.steps.map((_, at) => at === result.steps.length - 1 && value),
    );
    return result.steps
      .map(({ params }) => "key" in params && params.key)
      .join(" ");
  };
  // One letter, where it leads to the option at once. It searches onwards from the chosen one, and starts over.
  assert.equal(choose("Alpha", "All"), "A");
  assert.equal(choose("Z–A", "All"), "Z");
  assert.equal(choose("All", "Zoo"), "A");
  // Otherwise the letter would choose something else first.
  assert.equal(
    choose("Apricot", "All"),
    "Alt+ArrowDown ArrowDown ArrowDown ArrowDown Enter",
  );
  assert.equal(choose("Alpha", "Apple"), "Alt+ArrowDown ArrowUp Enter");
  // Not every keyboard has a key for this letter.
  assert.equal(choose("Éclair", "Apricot"), "Alt+ArrowDown ArrowDown Enter");
  // The arrows pass a disabled option, but they can start at one.
  assert.equal(
    choose("Apricot", "All", names, ["Apple"]),
    "Alt+ArrowDown ArrowDown ArrowDown Enter",
  );
  assert.equal(choose("Apple", "All", names, ["All", "Alpha"]), "A");

  assert.match(choose("Apple", "Apple"), /"Apple" is chosen already/);
  assert.match(choose("Pear", "All"), /0 options "Pear"/);
  assert.match(choose("Apple", "All", names, ["Apple"]), /0 options "Apple"/);
  assert.match(choose("Zoo", "All", [...names, "Zoo"]), /2 options "Zoo"/);
  assert.match(choose("Apricot", ""), /no option of the list is chosen/);
});

test("focus/navigation-tree continues inside a menu that the last interaction opened", () => {
  const object = (
    key: string,
    role: string,
    focus: RecognizedObject["focus"],
  ): RecognizedObject => ({ key, role, name: key, focus });
  const opener = object("Actions", "button", "stop");
  const next = object("Next", "button", "stop");
  const items = ["Details", "Move", "Rename"].map((name) =>
    object(name, "menuitem", "programmatic"),
  );
  const [details, move, rename] = items as [
    RecognizedObject,
    RecognizedObject,
    RecognizedObject,
  ];
  const destination = object("Destination", "menuitem", "programmatic");
  const widget = (
    role: string,
    key: string,
    members: readonly RecognizedObject[],
    by: RecognizedObject,
  ): RecognizedStop => ({
    kind: "widget",
    container: object(key, role, "programmatic"),
    items: members,
    openers: [by],
  });
  const pageWith = (...open: RecognizedStop[]): RecognizedStructure => ({
    surfaces: [
      {
        kind: "surface",
        container: object("doc", "document", "none"),
        openers: [],
        stops: [
          { kind: "object", object: opener },
          ...open,
          { kind: "object", object: next },
        ],
      },
    ],
  });
  const closed = pageWith();
  const menu = widget("menu", "menu", items, opener);
  const opened = pageWith(menu);
  const { startAfter, derive } = navigationTreeMaterialiser;

  // Opening a menu moves the user to its first item, so its items are reached by item moves and never by Tab.
  const inMenu = startAfter(
    { kind: "interaction", target: opener, before: closed },
    opened,
  );
  assert.deepEqual(inMenu, { kind: "object", object: details });
  const toRename = derive({
    inputMode: "keyboard",
    target: rename,
    targetLocators: [],
    intent: { kind: "activate" },
    start: inMenu,
    structure: opened,
  });
  assert.equal(toRename.kind, "steps");
  assert.deepEqual(
    toRename.steps.map(({ params }) => params.key),
    ["ArrowDown", "ArrowDown", "Enter"],
  );

  // A submenu does the same from the item that opened it.
  assert.deepEqual(
    startAfter(
      { kind: "interaction", target: move, before: opened },
      pageWith(menu, widget("menu", "submenu", [destination], move)),
    ),
    { kind: "object", object: destination },
  );
  // A menu that was open before does not, and neither does a widget that is only revealed.
  assert.deepEqual(
    startAfter({ kind: "interaction", target: next, before: opened }, opened),
    { kind: "object", object: next },
  );
  assert.deepEqual(
    startAfter(
      { kind: "interaction", target: opener, before: closed },
      pageWith(widget("tree", "tree", items, opener)),
    ),
    { kind: "object", object: opener },
  );
});

test("focus/shortcuts leaves an open menu or dialog, but only where the path returns", () => {
  const object = (key: string, role: string): RecognizedObject => ({
    key,
    role,
    name: key,
    focus: "stop",
  });
  const opener = object("Go to folder", "button");
  const item = object("Documents", "menuitem");
  const cancel = object("Cancel", "button");
  const surface = (
    role: string,
    ...stops: readonly RecognizedStop[]
  ): RecognizedStructure["surfaces"][number] => ({
    kind: "surface",
    container: object(role, role),
    openers: [],
    stops,
  });
  const page = surface(
    "document",
    { kind: "object", object: opener },
    {
      kind: "widget",
      container: object("Folders", "menu"),
      items: [item],
      openers: [opener],
    },
  );
  const targetLocators: readonly Locator[] = [];
  const request = (
    at: RecognizedObject,
    target: RecognizedObject,
    ...over: readonly RecognizedStructure["surfaces"][number][]
  ): CanonicalRequest => ({
    inputMode: "keyboard",
    target,
    targetLocators,
    intent: { kind: "activate" },
    start: { kind: "object", object: at },
    structure: { surfaces: [page, ...over] },
  });
  const escape = {
    kind: "steps",
    steps: [
      { kind: "press", target: targetLocators, params: { key: "Escape" } },
    ],
  };
  const { derive } = shortcuts;
  const inMenu = request(item, opener);
  const inDialog = (role: string) =>
    request(cancel, cancel, surface(role, { kind: "object", object: cancel }));

  assert.deepEqual(derive({ ...inMenu, returns: true }), escape);
  for (const role of ["dialog", "alertdialog"])
    assert.deepEqual(derive({ ...inDialog(role), returns: true }), escape);
  // The page alone cannot tell a button that leaves from one that confirms.
  assert.equal(derive(inDialog("dialog")).kind, "unknown");
  assert.equal(derive(inMenu).kind, "unknown");
  // Nothing is open around the user, so there is nothing to leave.
  assert.equal(
    derive({ ...request(opener, opener), returns: true }).kind,
    "unknown",
  );
  assert.equal(shortcutsPlugin.role, "canonical");
  assert.throws(() => shortcutsPlugin.create({ extra: true }), /extra/);

  // By walking there is no way back to the opener, because leaving a menu closes it.
  assert.equal(navigationTreeMaterialiser.derive(inMenu).kind, "unknown");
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
      return { kind: "arrived", pressed: ["Tab", "Tab"] };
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
    { kind: "press", params: { key: "Tab", focus: "moves" } },
    { kind: "press", params: { key: "Tab", focus: "moves" }, target: locators },
    { kind: "press", params: { key: "Enter" } },
  ]);

  // Already at target yields 0 moves and the activation names the target.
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
    { kind: "press", params: { key: "Enter", focus: "at" }, target: locators },
  ]);
});
