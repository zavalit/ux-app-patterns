// Pure, handle-free contract between executor-playwright and its observers / external strategies.
// Zero vendor imports, zero browser handles, zero DOM globals, zero route orchestration.
import {
  contract,
  type CheckResult,
  type DataContractId,
  type DeclaredCheck,
  type Description,
  type Locator,
  type PhysicalStep,
  type PlatformCapabilities,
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
 * Read-only, handle-free Web observation capabilities supplied exclusively to Playwright observers.
 * Never exposes browser handles, DOM mutations, or physical probing capabilities.
 */
export type PlaywrightObserverPlatform = Readonly<{
  readonly inputMode: string;
  compareRecordedTarget(
    stepIndex: number,
    selector: string,
  ): Promise<ElementSelectorRelation>;
}>;

/**
 * Strictly read-only Web observation capabilities supplied to strategy preparation (`Session.observation`).
 * Never exposes physical probing or live focus position.
 */
export type PlaywrightReadPlatform = Readonly<{
  readonly inputMode: string;
  isHovered?(locators: readonly Locator[]): Promise<boolean>;
  recognizeTarget?(locators: readonly Locator[]): Promise<RecognizedTarget>;
}>;

/**
 * Effectful Web recovery capabilities supplied exclusively after continuation is authorized (`Session.recovery`).
 * Exposes live observed focus and bounded retracing keyboard probing.
 */
export type PlaywrightRecoveryPlatform = Readonly<{
  readonly inputMode: string;
  recognizeObservedTarget?(
    locators: readonly Locator[],
  ): Promise<ObservedTargetPage>;
  readonly keyboardProbe?: KeyboardProbe;
}>;

export type PlaywrightPlatform = PlatformCapabilities<
  PlaywrightReadPlatform,
  PlaywrightRecoveryPlatform
>;

export const playwrightContract = contract<PlaywrightPlatform>(
  "@ux-app-patterns/playwright/v1",
);

/** Native Playwright trace archive format contract. */
export const playwrightTraceContract: DataContractId = "playwright/trace";

export type PlaywrightObserver = Readonly<{
  verify(
    check: DeclaredCheck,
    platform: PlaywrightObserverPlatform,
  ): Promise<CheckResult>;
}>;

// --- Typed Playwright Keyboard Step Protocol ---

/**
 * All that the keyboard executor can do. Which key it is and what it means is known only to strategies.
 * `focus: "moves"`: the key only moves the focus, onto `target` when there is one.
 * `focus: "at"`: the focus has to be at `target` before. Without `focus`, `target` only has to be there.
 * `chooses`: after the key, `target` is a select in which the option of this name is chosen.
 * A press that does not only move the focus may take the transition, so no recovery follows it.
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
}>;

/** The document surface first, topmost modal surface last. */
export type RecognizedStructure = Readonly<{
  surfaces: readonly [RecognizedSurface, ...RecognizedSurface[]];
}>;

/** Stateless read-only snapshot of visible UI structure and target object (never includes live focus). */
export type RecognizedTarget = Readonly<{
  structure: RecognizedStructure;
  target: RecognizedObject;
}>;

/** Observed UI snapshot including live focus position, supplied exclusively during authorized recovery. */
export type ObservedTargetPage = RecognizedTarget &
  Readonly<{
    observedPosition?: RecognizedObject;
  }>;

// --- Bounded Keyboard Probe Capability ---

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
