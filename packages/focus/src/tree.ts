// Pure focus-tree lookup and minimal-targeting PlaywrightKeyboardStep builders owned by packages/focus.
// Depends strictly on @ux-app-patterns/execution-model and @ux-app-patterns/executor-playwright/contract.
import {
  assertNever,
  type InteractionIntent,
  type Locator,
} from "@ux-app-patterns/execution-model";
import type {
  PlaywrightKeyboardStep,
  RecognizedObject,
  RecognizedStop,
  RecognizedStructure,
  RecognizedSurface,
  RecognizedWidget,
} from "@ux-app-patterns/executor-playwright/contract";
import { activationKeyOf } from "./keys.ts";

export const describeObject = ({
  role,
  name,
}: Pick<RecognizedObject, "role" | "name">): string =>
  name ? `${role} "${name}"` : `unnamed ${role}`;

export const activeSurface = ({
  surfaces,
}: RecognizedStructure): RecognizedSurface => surfaces[surfaces.length - 1]!;

export const objectsOf = (stop: RecognizedStop): readonly RecognizedObject[] =>
  stop.kind === "object" ? [stop.object] : [stop.container, ...stop.items];

export const findObject = (
  surface: RecognizedSurface,
  key: string,
): RecognizedObject | undefined =>
  surface.stops.flatMap(objectsOf).find((object) => object.key === key);

export const widgetsOf = ({
  stops,
}: RecognizedSurface): readonly RecognizedWidget[] =>
  stops.filter((stop): stop is RecognizedWidget => stop.kind === "widget");

export function containersAround(
  { surfaces }: RecognizedStructure,
  key: string,
): readonly (RecognizedWidget | RecognizedSurface)[] {
  return surfaces.flatMap((surface) => {
    const stop = surface.stops.find((candidate) =>
      objectsOf(candidate).some((object) => object.key === key),
    );
    if (!stop) return [];
    return stop.kind === "widget" ? [stop, surface] : [surface];
  });
}

export const openContainers = ({
  surfaces,
}: RecognizedStructure): ReadonlySet<string> =>
  new Set(
    surfaces
      .flatMap((surface) => [surface, ...widgetsOf(surface)])
      .map(({ container }) => container.key),
  );

/**
 * The keys that lead to the target, then what is done there. Only the last move names the target, or the action itself
 * when there is no move.
 */
export function buildPhysicalSteps(
  keys: readonly string[],
  { role }: RecognizedObject,
  targetLocators: readonly Locator[],
  intent: InteractionIntent,
): readonly PlaywrightKeyboardStep[] {
  const moves: PlaywrightKeyboardStep[] = keys.map((key, index) => ({
    kind: "press",
    params: { key, focus: "moves" },
    ...(index === keys.length - 1 ? { target: targetLocators } : {}),
  }));
  switch (intent.kind) {
    case "reach":
      return moves;
    case "activate": {
      const key = activationKeyOf(role);
      return [
        ...moves,
        moves.length
          ? { kind: "press", params: { key } }
          : {
              kind: "press",
              params: { key, focus: "at" },
              target: targetLocators,
            },
      ];
    }
    case "mutate":
      return [
        ...moves,
        {
          kind: "type",
          params: { text: intent.value },
          ...(moves.length === 0 ? { target: targetLocators } : {}),
        },
      ];
    default:
      return assertNever(intent, "Unexpected interaction intent");
  }
}
