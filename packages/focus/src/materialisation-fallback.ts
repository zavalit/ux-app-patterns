// Safe fallback materialiser (`@ux-app-patterns/focus/materialisation-fallback`).
// Depends strictly on @ux-app-patterns/execution-model and @ux-app-patterns/executor-playwright/contract.
// Invoked only after runner authorizes continuation; explores bounded, retracing keyboard routes from live focus.
import type { FallbackMaterialiserPlugin } from "@ux-app-patterns/execution-model";
import {
  playwrightContract,
  type FallbackRequest,
  type FallbackResult,
  type PlaywrightFallbackMaterialiser,
  type PlaywrightPlatform,
  type ProbeLeg,
  type RecognizedObject,
  type RecognizedWidget,
} from "@ux-app-patterns/executor-playwright/contract";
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
    [{ moveKind: "nextStop", max: maxStops, stopAtKeys: [target.key] }],
    [{ moveKind: "previousStop", max: maxStops, stopAtKeys: [target.key] }],
  ];
  if (!widget) return direct;
  const insideKeys = [
    widget.container.key,
    ...widget.items.map(({ key }) => key),
  ];
  const enter: ProbeLeg = {
    moveKind: "nextStop",
    max: maxStops,
    stopAtKeys: insideKeys,
  };
  return [
    [enter, { moveKind: "nextItem", max: maxItems, stopAtKeys: [target.key] }],
    [
      enter,
      { moveKind: "previousItem", max: maxItems, stopAtKeys: [target.key] },
    ],
    ...direct,
  ];
}

export const focusFallbackMaterialiser: PlaywrightFallbackMaterialiser =
  Object.freeze({
    async recover(request: FallbackRequest): Promise<FallbackResult> {
      const {
        target,
        targetLocators,
        intent,
        structure,
        observedPosition,
        probe,
      } = request;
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
        return {
          kind: "steps",
          steps: buildPhysicalSteps([], targetLocators, intent),
        };
      }

      const widget = widgetsOf(activeSurface(structure)).find(({ items }) =>
        items.some(({ key }) => key === target.key),
      );
      const probed = await probe.explore({
        fromKey: observedPosition.key,
        routes: routesTo(target, widget),
      });
      if (probed.kind === "none") return probed;
      return {
        kind: "steps",
        steps: buildPhysicalSteps(probed.moveKinds, targetLocators, intent),
      };
    },
  });

export const materialisationFallbackPlugin: FallbackMaterialiserPlugin<PlaywrightPlatform> =
  {
    kind: "fallback-materialiser",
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
