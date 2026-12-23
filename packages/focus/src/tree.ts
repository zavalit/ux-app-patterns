// Pure focus-tree lookup and minimal-targeting PlaywrightKeyboardStep builders owned by packages/focus.
// Depends strictly on @ux-app-patterns/execution-model and @ux-app-patterns/executor-playwright/contract.
import {
  assertNever,
  type InteractionIntent,
  type Locator,
} from "@ux-app-patterns/execution-model";
import type {
  KeyboardMoveKind,
  PlaywrightKeyboardStep,
  RecognizedObject,
  RecognizedStop,
  RecognizedStructure,
  RecognizedSurface,
  RecognizedWidget,
} from "@ux-app-patterns/executor-playwright/contract";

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
 * Converts typed KeyboardMoveKinds + interaction intent into minimal-targeting PlaywrightKeyboardSteps:
 * intermediate MoveSteps omit `target`; only the final MoveStep (or ActivationStep/MutationStep
 * when 0 moves) carries the modeled target locators.
 */
export function buildPhysicalSteps(
  moveKinds: readonly KeyboardMoveKind[],
  targetLocators: readonly Locator[],
  intent: InteractionIntent,
): readonly PlaywrightKeyboardStep[] {
  const moves: PlaywrightKeyboardStep[] = moveKinds.map((moveKind, index) => ({
    kind: "MoveStep",
    params: { moveKind },
    ...(index === moveKinds.length - 1 ? { target: targetLocators } : {}),
  }));
  switch (intent.kind) {
    case "reach":
      return moves;
    case "activate":
      return [
        ...moves,
        {
          kind: "ActivationStep",
          ...(moves.length === 0 ? { target: targetLocators } : {}),
        },
      ];
    case "mutate":
      return [
        ...moves,
        {
          kind: "MutationStep",
          params: { value: intent.value },
          ...(moves.length === 0 ? { target: targetLocators } : {}),
        },
      ];
    default:
      return assertNever(intent, "Unexpected interaction intent");
  }
}
