// Pure, Playwright-free interaction strategies: canonical derivation (with explicit progression)
// and optional fallback discovery over the handle-free PlaywrightPlatform contract.
import {
  assertNever,
  type DerivationResult,
  type InteractionIntent,
  type InteractionStrategy,
  type InteractionTarget,
} from "@ux-app-patterns/execution-model";
import type {
  CanonicalEnd,
  PlaywrightCanonicalMaterialiser,
  PlaywrightFallbackMaterialiser,
  PlaywrightPlatform,
  RecognizedObject,
  RecognizedStop,
  RecognizedStructure,
  RecognizedSurface,
  RecognizedTargetPage,
  RecognizedWidget,
} from "./contract.ts";
import { canonicalOf } from "./materialisers.ts";

/** Explicit immutable canonical progression value threaded across interactions by the caller. */
export type CanonicalProgression = Readonly<{
  end: CanonicalEnd;
  openers: Readonly<Record<string, readonly RecognizedObject[]>>;
}>;

export const initialCanonicalProgression: CanonicalProgression = Object.freeze({
  end: { kind: "entry" },
  openers: Object.freeze({}),
});

function openContainerKeys({
  surfaces,
}: RecognizedStructure): ReadonlySet<string> {
  return new Set(
    surfaces.flatMap((surface) => [
      surface.container.key,
      ...surface.stops
        .filter((stop): stop is RecognizedWidget => stop.kind === "widget")
        .map((widget) => widget.container.key),
    ]),
  );
}

function enclosingOpeners(
  { surfaces }: RecognizedStructure,
  key: string,
): readonly RecognizedObject[] {
  for (const surface of surfaces) {
    const stop = surface.stops.find((candidate) =>
      candidate.kind === "object"
        ? candidate.object.key === key
        : candidate.container.key === key ||
          candidate.items.some((item) => item.key === key),
    );
    if (!stop) continue;
    return stop.kind === "widget"
      ? [...stop.openers, ...surface.openers]
      : surface.openers;
  }
  return [];
}

/** Purely enriches a raw recognized DOM structure with container openers derived from prior progression. */
export function enrichStructure(
  raw: RecognizedStructure,
  progression: CanonicalProgression,
): Readonly<{
  structure: RecognizedStructure;
  openers: Readonly<Record<string, readonly RecognizedObject[]>>;
}> {
  const openers: Record<string, readonly RecognizedObject[]> = {
    ...progression.openers,
  };
  if (progression.end.kind === "interaction") {
    const { before, target } = progression.end;
    const previousOpen = openContainerKeys(before);
    const openedBy = [target, ...enclosingOpeners(before, target.key)];
    for (const container of openContainerKeys(raw)) {
      if (!previousOpen.has(container)) openers[container] = openedBy;
    }
  }
  const stampStop = (stop: RecognizedStop): RecognizedStop =>
    stop.kind === "widget"
      ? { ...stop, openers: openers[stop.container.key] ?? [] }
      : stop;
  const stampSurface = (surface: RecognizedSurface): RecognizedSurface => ({
    ...surface,
    openers: openers[surface.container.key] ?? [],
    stops: surface.stops.map(stampStop),
  });
  const [documentSurface, ...modals] = raw.surfaces;
  return {
    structure: {
      surfaces: [stampSurface(documentSurface), ...modals.map(stampSurface)],
    },
    openers,
  };
}

/** Pure canonical derivation: never mutates state or touches live focus. */
export function deriveKeyboardCanonical(
  canonical: Required<PlaywrightCanonicalMaterialiser>,
  previous: CanonicalProgression,
  observed: RecognizedTargetPage,
  target: InteractionTarget,
  intent: InteractionIntent,
): Readonly<{
  steps: DerivationResult["steps"];
  progression: CanonicalProgression;
}> {
  const { structure, openers } = enrichStructure(observed.structure, previous);
  const start = canonical.startAfter(previous.end, structure);
  const derived = canonical.derive({
    inputMode: "keyboard",
    target: observed.target,
    targetLocators: target.locators,
    intent,
    start,
    structure,
    ...(target.returns && { returns: true as const }),
  });
  if (derived.kind === "unknown")
    throw new Error(`Canonical interaction is unknown: ${derived.reason}`);
  return {
    steps: derived.steps,
    progression: {
      end: { kind: "interaction", target: observed.target, before: structure },
      openers,
    },
  };
}

function progressionOf(value: unknown): CanonicalProgression {
  if (value === undefined) return initialCanonicalProgression;
  if (
    typeof value === "object" &&
    value !== null &&
    "end" in value &&
    "openers" in value
  )
    return value as CanonicalProgression;
  throw new Error("Invalid canonical progression value");
}

const defaultStrategy: InteractionStrategy<PlaywrightPlatform> = {
  async derive(platform, { locators }, intent) {
    switch (intent.kind) {
      case "reach":
        return { steps: [{ kind: "pointAt", target: locators }] };
      case "activate": {
        if (!platform.isHovered)
          throw new Error("Playwright platform does not support hover checks");
        const hovered = await platform.isHovered(locators);
        return {
          steps: hovered
            ? [{ kind: "activate", target: locators }]
            : [
                { kind: "pointAt", target: locators },
                { kind: "activate", target: locators },
              ],
        };
      }
      case "mutate": {
        if (!platform.isHovered)
          throw new Error("Playwright platform does not support hover checks");
        const hovered = await platform.isHovered(locators);
        return {
          steps: [
            ...(hovered ? [] : [{ kind: "pointAt", target: locators }]),
            { kind: "activate", target: locators },
            {
              kind: "mutate",
              target: locators,
              params: { value: intent.value },
            },
          ],
        };
      }
      default:
        return assertNever(intent, "Unexpected interaction intent");
    }
  },
};

const touchStrategy: InteractionStrategy<PlaywrightPlatform> = {
  async derive(_platform, { locators }, intent) {
    switch (intent.kind) {
      case "reach":
        throw new Error(
          "Unsupported: touch adjacency needs a declared gesture; tapping can activate a different command",
        );
      case "activate":
        return { steps: [{ kind: "tap", target: locators }] };
      case "mutate":
        return {
          steps: [
            { kind: "tap", target: locators },
            {
              kind: "mutate",
              target: locators,
              params: { value: intent.value },
            },
          ],
        };
      default:
        return assertNever(intent, "Unexpected interaction intent");
    }
  },
};

export type PlaywrightStrategyOptions = Readonly<{
  inputMode: string;
  canonical?: readonly PlaywrightCanonicalMaterialiser[];
  fallback?: PlaywrightFallbackMaterialiser;
}>;

/** Creates a stateless InteractionStrategy for a Playwright inputMode, keeping strategy ownership outside Session. */
export function createPlaywrightStrategy({
  inputMode,
  canonical = [],
  fallback,
}: PlaywrightStrategyOptions): InteractionStrategy<PlaywrightPlatform> {
  switch (inputMode) {
    case "default":
    case "touch":
      if (canonical.length || fallback)
        throw new Error(
          `Playwright inputMode ${inputMode} does not support canonical/fallback materialisers`,
        );
      return inputMode === "default" ? defaultStrategy : touchStrategy;
    case "keyboard": {
      if (!canonical.length)
        throw new Error(
          "Playwright inputMode keyboard has no route of its own, so it needs a canonical materialiser",
        );
      const composed = canonicalOf(canonical);
      return {
        async derive(platform, target, intent, progression) {
          if (!platform.recognizeTarget)
            throw new Error(
              "Playwright platform does not expose target structure recognition",
            );
          const observed = await platform.recognizeTarget(target.locators);
          return deriveKeyboardCanonical(
            composed,
            progressionOf(progression),
            observed,
            target,
            intent,
          );
        },
        ...(fallback
          ? {
              async recover(platform, target, intent) {
                if (!platform.recognizeTarget || !platform.keyboardProbe)
                  throw new Error(
                    "Playwright platform does not expose keyboard fallback capabilities",
                  );
                const observed = await platform.recognizeTarget(
                  target.locators,
                );
                return fallback.recover({
                  inputMode: "keyboard",
                  target: observed.target,
                  targetLocators: target.locators,
                  intent,
                  structure: observed.structure,
                  ...(observed.observedPosition
                    ? { observedPosition: observed.observedPosition }
                    : {}),
                  probe: platform.keyboardProbe,
                });
              },
            }
          : {}),
      };
    }
    default:
      throw new Error(
        `Unsupported Playwright inputMode ${inputMode}; supported: default, keyboard, touch`,
      );
  }
}
