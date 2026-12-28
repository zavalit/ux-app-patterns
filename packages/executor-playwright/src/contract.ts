// Pure, handle-free contract between executor-playwright and its observers / materialisers.
// Zero vendor imports, zero browser handles, zero DOM globals, zero executable step builders.
import {
  contract,
  type CheckResult,
  type DeclaredCheck,
  type Description,
  type InteractionIntent,
  type Locator,
  type PhysicalStep,
} from "@ux-app-patterns/execution-model";

/**
 * Result of comparing a session-recorded step target against the first element matching a CSS selector.
 * Keeps browser handles and page access completely private inside executor-playwright.
 */
export type ElementSelectorRelation =
  | Readonly<{ kind: "same" }>
  | Readonly<{ kind: "contains" }>
  | Readonly<{ kind: "other"; matched: Description }>
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "disconnected" }>
  | Readonly<{ kind: "unknown"; reason: string }>;

/**
 * Handle-free, black-box Web capabilities published to Playwright observers and strategies.
 * Never exposes raw browser handles or page controls so plugins cannot leak resources or mutate the page.
 */
export type PlaywrightPlatform = Readonly<{
  readonly inputMode: string;
  compareRecordedTarget(
    stepIndex: number,
    selector: string,
  ): Promise<ElementSelectorRelation>;
  isHovered?(locators: readonly Locator[]): Promise<boolean>;
  recognizeTarget?(locators: readonly Locator[]): Promise<RecognizedTargetPage>;
  readonly keyboardProbe?: KeyboardProbe;
}>;

export const playwrightContract = contract<PlaywrightPlatform>(
  "@ux-app-patterns/playwright/v1",
);

export type PlaywrightObserver = Readonly<{
  verify(
    check: DeclaredCheck,
    platform: PlaywrightPlatform,
  ): Promise<CheckResult>;
}>;

// --- Typed Playwright Keyboard Step Protocol ---

/**
 * All that the keyboard executor can do. Which key it is and what it means is known only to the materialiser.
 * `focus: "moves"`: the key only moves the focus, onto `target` when there is one.
 * `focus: "at"`: the focus has to be at `target` before. Without `focus`, `target` only has to be there.
 * `chooses`: after the key, `target` is a select in which the option of this name is chosen.
 * A press that does not only move the focus may take the transition, so no fallback follows it.
 */
export type PlaywrightKeyboardStep = (
  | Readonly<{
      kind: "press";
      target?: readonly Locator[];
      params: Readonly<{
        key: string;
        focus?: "moves" | "at";
        chooses?: string;
      }>;
    }>
  | Readonly<{
      kind: "type";
      target?: readonly Locator[];
      params: Readonly<{ text: string }>;
    }>
) &
  PhysicalStep;

// --- Pure Recognized UI Structure Data Model ---

/** Single source of truth for WAI-ARIA composite widgets: item role -> enclosing widget container roles. */
export const compositeContainers: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    tab: ["tablist"],
    menuitem: ["menu", "menubar"],
    menuitemcheckbox: ["menu", "menubar"],
    menuitemradio: ["menu", "menubar"],
    option: ["listbox"],
    treeitem: ["tree", "treegrid"],
    radio: ["radiogroup"],
  });

/** Container roles of composite widgets, derived once from `compositeContainers`. */
export const compositeWidgetRoles: ReadonlySet<string> = new Set(
  Object.values(compositeContainers).flat(),
);

/** An option that a select shows in its list. */
export type RecognizedOption = Readonly<{
  name: string;
  chosen: boolean;
  disabled: boolean;
}>;

/** One recognized object on the page that a user can be at or act on. */
export type RecognizedObject = Readonly<{
  /** Stable key within a single document lifecycle. */
  key: string;
  role: string;
  name: string;
  /**
   * `stop`: in sequential focus order. `programmatic`: explicit negative tabindex.
   * `missing`: control left unfocusable. `none`: not a control.
   */
  focus: "stop" | "programmatic" | "missing" | "none";
  /** Only for a native select that opens a list to choose one option from, in the order of that list. */
  options?: readonly RecognizedOption[];
}>;

/** A recognized composite widget whose items are ordered in document order. */
export type RecognizedWidget = Readonly<{
  kind: "widget";
  container: RecognizedObject;
  items: readonly RecognizedObject[];
  /** Key of the currently selected, checked, or active item. */
  current?: string;
  openers: readonly RecognizedObject[];
}>;

/** One entry in the document order of a surface. */
export type RecognizedStop =
  Readonly<{ kind: "object"; object: RecognizedObject }> | RecognizedWidget;

/** The document or an open modal surface above it. */
export type RecognizedSurface = Readonly<{
  kind: "surface";
  container: RecognizedObject;
  autofocus?: string;
  stops: readonly RecognizedStop[];
  openers: readonly RecognizedObject[];
}>;

/** The document surface first, topmost modal surface last. */
export type RecognizedStructure = Readonly<{
  surfaces: readonly [RecognizedSurface, ...RecognizedSurface[]];
}>;

/** Stateless read-only snapshot of a recognized UI structure and resolved target object. */
export type RecognizedTargetPage = Readonly<{
  structure: RecognizedStructure;
  target: RecognizedObject;
  observedPosition?: RecognizedObject;
}>;

// --- Pure Canonical & Safe Fallback Materialiser Contracts ---

/** Where the user is expected to be based purely on intended canonical progression (never live focus). */
export type ExpectedStart =
  | Readonly<{ kind: "document" }>
  | Readonly<{ kind: "object"; object: RecognizedObject }>
  | Readonly<{ kind: "unknown"; reason: string }>;

/** End of the prior intended canonical progression. */
export type CanonicalEnd =
  | Readonly<{ kind: "entry" }>
  | Readonly<{
      kind: "interaction";
      target: RecognizedObject;
      before: RecognizedStructure;
    }>;

export type CanonicalRequest = Readonly<{
  inputMode: string;
  target: RecognizedObject;
  targetLocators: readonly Locator[];
  intent: InteractionIntent;
  start: ExpectedStart;
  structure: RecognizedStructure;
  /** This interaction leaves what an earlier one opened. */
  returns?: true;
}>;

export type CanonicalResult =
  | Readonly<{ kind: "steps"; steps: readonly PlaywrightKeyboardStep[] }>
  | Readonly<{ kind: "unknown"; reason: string }>;

/**
 * Pure canonical derivation contract: operates strictly on RecognizedStructure and ExpectedStart.
 * Never receives live focus or execution failures.
 */
export type PlaywrightCanonicalMaterialiser = Readonly<{
  derive(request: CanonicalRequest): CanonicalResult;
  /** Only a materialiser that knows where the user is expected to be offers this. */
  startAfter?(end: CanonicalEnd, structure: RecognizedStructure): ExpectedStart;
}>;

export type ProbeLeg = Readonly<{
  key: string;
  /** The key that undoes it. */
  back: string;
  max: number;
  stopAtKeys: readonly string[];
}>;

export type MoveProbeResult =
  | Readonly<{ kind: "arrived"; pressed: readonly string[] }>
  | Readonly<{ kind: "none"; reason: string }>;

/** Handle-free, bounded, retracing probe executed by executor-playwright under AttemptOutcome observation. */
export type KeyboardProbe = Readonly<{
  explore(
    request: Readonly<{
      fromKey: string;
      routes: readonly (readonly ProbeLeg[])[];
    }>,
  ): Promise<MoveProbeResult>;
}>;

export type FallbackRequest = Readonly<{
  inputMode: string;
  target: RecognizedObject;
  targetLocators: readonly Locator[];
  intent: InteractionIntent;
  structure: RecognizedStructure;
  observedPosition?: RecognizedObject;
  probe: KeyboardProbe;
}>;

export type FallbackResult =
  | Readonly<{ kind: "steps"; steps: readonly PlaywrightKeyboardStep[] }>
  | Readonly<{ kind: "none"; reason: string }>;

/** Safe fallback recovery contract, invoked only after runner authorizes continuation. */
export type PlaywrightFallbackMaterialiser = Readonly<{
  recover(request: FallbackRequest): Promise<FallbackResult>;
}>;
