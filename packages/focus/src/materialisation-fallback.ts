// Safe fallback materialiser (`@ux-app-patterns/focus/materialisation-fallback`).
// Depends strictly on @ux-app-patterns/execution-model and @ux-app-patterns/executor-playwright/contract.
// Invoked only after runner authorizes continuation; explores bounded, retracing keyboard routes from live focus.
import type {
  FallbackMaterialiser,
  FallbackMaterialiserPlugin,
  InteractionIntent,
  Locator,
  RecoveryResult,
} from "@ux-app-patterns/execution-model";
import {
  playwrightContract,
  type KeyboardProbe,
  type PlaywrightPlatform,
  type PlaywrightRecoveryPlatform,
  type ProbeLeg,
  type RecognizedObject,
  type RecognizedStructure,
  type RecognizedWidget,
} from "@ux-app-patterns/executor-playwright/contract";
import { moveKeys } from "./keys.ts";
import {
  activeSurface,
  buildPhysicalSteps,
  describeObject,
  widgetsOf,
} from "./tree.ts";

const maxStops = 150;
const maxItems = 30;

function routesTo(
  target: RecognizedObject,
  widget?: RecognizedWidget,
): readonly (readonly ProbeLeg[])[] {
  const direct: (readonly ProbeLeg[])[] = [
    [{ ...moveKeys.nextStop, max: maxStops, stopAtKeys: [target.key] }],
    [{ ...moveKeys.previousStop, max: maxStops, stopAtKeys: [target.key] }],
  ];
  if (!widget) return direct;
  const insideKeys = [
    widget.container.key,
    ...widget.items.map(({ key }) => key),
  ];
  const enter: ProbeLeg = {
    ...moveKeys.nextStop,
    max: maxStops,
    stopAtKeys: insideKeys,
  };
  return [
    [enter, { ...moveKeys.nextItem, max: maxItems, stopAtKeys: [target.key] }],
    [
      enter,
      { ...moveKeys.previousItem, max: maxItems, stopAtKeys: [target.key] },
    ],
    ...direct,
  ];
}

export type FocusFallbackRequest = Readonly<{
  target: RecognizedObject;
  targetLocators: readonly Locator[];
  intent: InteractionIntent;
  structure: RecognizedStructure;
  observedPosition?: RecognizedObject;
  probe: KeyboardProbe;
}>;

export async function recoverFocusSteps({
  target,
  targetLocators,
  intent,
  structure,
  observedPosition,
  probe,
}: FocusFallbackRequest): Promise<RecoveryResult> {
  const recovered = (pressed: readonly string[]): RecoveryResult => {
    const built = buildPhysicalSteps(pressed, target, targetLocators, intent);
    return built.kind === "steps"
      ? built
      : { kind: "none", reason: built.reason };
  };
  if (!observedPosition) {
    return {
      kind: "none",
      reason: `no focused object was observed to search from toward ${describeObject(target)}`,
    };
  }
  if (observedPosition.key === target.key) {
    if (intent.kind === "reach") {
      return {
        kind: "none",
        reason: `focus is already at ${describeObject(target)}`,
      };
    }
    return recovered([]);
  }

  const widget = widgetsOf(activeSurface(structure)).find(({ items }) =>
    items.some(({ key }) => key === target.key),
  );
  const probed = await probe.explore({
    fromKey: observedPosition.key,
    routes: routesTo(target, widget),
  });
  if (probed.kind === "none") return probed;
  return recovered(probed.pressed);
}

export const focusFallbackMaterialiser: FallbackMaterialiser<PlaywrightRecoveryPlatform> =
  Object.freeze({
    async recover(recovery, target, intent): Promise<RecoveryResult> {
      if (!recovery.recognizeObservedTarget || !recovery.keyboardProbe)
        throw new Error(
          "Playwright recovery platform does not expose keyboard fallback capabilities",
        );
      const observed = await recovery.recognizeObservedTarget(target.locators);
      return recoverFocusSteps({
        target: observed.target,
        targetLocators: target.locators,
        intent,
        structure: observed.structure,
        ...(observed.observedPosition
          ? { observedPosition: observed.observedPosition }
          : {}),
        probe: recovery.keyboardProbe,
      });
    },
  });

export const materialisationFallbackPlugin: FallbackMaterialiserPlugin<PlaywrightPlatform> =
  {
    kind: "materialiser",
    role: "fallback",
    platformContract: playwrightContract,
    requiredInputModes: ["keyboard"],
    create(options) {
      const unknown = Object.keys(options);
      if (unknown.length)
        throw new Error(
          `Fallback materialiser focus/materialisation-fallback: unknown options ${unknown.join(", ")}`,
        );
      return focusFallbackMaterialiser;
    },
  };

export default materialisationFallbackPlugin;
