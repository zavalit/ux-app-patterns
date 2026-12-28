// Pure focus-tree lookup and minimal-targeting PlaywrightKeyboardStep builders owned by packages/focus.
// Depends strictly on @ux-app-patterns/execution-model and @ux-app-patterns/executor-playwright/contract.
import {
  assertNever,
  type CanonicalOutcome,
  type InteractionIntent,
  type Locator,
} from "@ux-app-patterns/execution-model";
import type {
  PlaywrightKeyboardStep,
  RecognizedObject,
  RecognizedOption,
  RecognizedStop,
  RecognizedStructure,
  RecognizedSurface,
} from "@ux-app-patterns/executor-playwright/contract";
import { activationKeyOf, letterKeyOf, listKeys, moveKeys } from "./keys.ts";

export const describeObject = ({
  role,
  name,
}: Pick<RecognizedObject, "role" | "name">): string =>
  name ? `${role} "${name}"` : `unnamed ${role}`;

export const activeSurface = <S extends RecognizedSurface>({
  surfaces,
}: Readonly<{ surfaces: readonly [S, ...S[]] }>): S =>
  surfaces[surfaces.length - 1]!;

export const objectsOf = (stop: RecognizedStop): readonly RecognizedObject[] =>
  stop.kind === "object" ? [stop.object] : [stop.container, ...stop.items];

export const findObject = (
  surface: RecognizedSurface,
  key: string,
): RecognizedObject | undefined =>
  surface.stops.flatMap(objectsOf).find((object) => object.key === key);

export const widgetsOf = <S extends RecognizedSurface>({
  stops,
}: S): readonly Extract<S["stops"][number], { kind: "widget" }>[] =>
  stops.filter(
    (stop): stop is Extract<S["stops"][number], { kind: "widget" }> =>
      stop.kind === "widget",
  );

export function containersAround<S extends RecognizedSurface>(
  { surfaces }: Readonly<{ surfaces: readonly [S, ...S[]] }>,
  key: string,
): readonly (Extract<S["stops"][number], { kind: "widget" }> | S)[] {
  return surfaces.flatMap((surface) => {
    const stop = surface.stops.find((candidate) =>
      objectsOf(candidate).some((object) => object.key === key),
    );
    if (!stop) return [];
    return stop.kind === "widget"
      ? [stop as Extract<S["stops"][number], { kind: "widget" }>, surface]
      : [surface];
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
 * The keys that choose an option, so that the page is told of one choice only. On a closed select, a letter chooses the
 * next option that starts with it: that is enough if this is the wanted one, and it works on every platform. Any further
 * letter or arrow would choose what lies in between. In the open list, nothing is chosen until it is committed.
 */
function choosingKeys(
  options: readonly RecognizedOption[],
  wanted: string,
):
  | Readonly<{ kind: "keys"; keys: readonly string[] }>
  | Readonly<{ kind: "unknown"; reason: string }> {
  const unknown = (reason: string) => ({ kind: "unknown", reason }) as const;
  const selectable = options.filter(
    ({ disabled, chosen }) => !disabled || chosen,
  );
  const targets = selectable.filter(({ name }) => name === wanted);
  const from = selectable.findIndex(({ chosen }) => chosen);
  const [target] = targets;
  if (!target || targets.length > 1)
    return unknown(`${targets.length} options "${wanted}" can be chosen`);
  if (target.chosen) return unknown(`the option "${wanted}" is chosen already`);
  if (from < 0) return unknown("no option of the list is chosen to start from");

  const letter = letterKeyOf(wanted);
  const following = [
    ...selectable.slice(from + 1),
    ...selectable.slice(0, from),
  ];
  const next = following.find(
    ({ name }) => letter && name.toLowerCase().startsWith(letter.toLowerCase()),
  );
  if (letter && next === target) return { kind: "keys", keys: [letter] };

  const distance = selectable.indexOf(target) - from;
  const { key } = distance > 0 ? moveKeys.nextItem : moveKeys.previousItem;
  return {
    kind: "keys",
    keys: [
      listKeys.open,
      ...Array.from({ length: Math.abs(distance) }, () => key),
      listKeys.commit,
    ],
  };
}

/**
 * The keys that lead to the target, then what is done there. Only the last move names the target, or the action itself
 * when there is no move.
 */
export function buildPhysicalSteps(
  keys: readonly string[],
  { role, options }: RecognizedObject,
  targetLocators: readonly Locator[],
  intent: InteractionIntent,
): CanonicalOutcome {
  const moves: PlaywrightKeyboardStep[] = keys.map((key, index) => ({
    kind: "press",
    params: { key, focus: "moves" },
    ...(index === keys.length - 1 ? { target: targetLocators } : {}),
  }));
  const then = (
    ...steps: readonly PlaywrightKeyboardStep[]
  ): CanonicalOutcome => ({ kind: "steps", steps: [...moves, ...steps] });
  switch (intent.kind) {
    case "reach":
      return then();
    case "activate": {
      const key = activationKeyOf(role);
      return then(
        moves.length
          ? { kind: "press", params: { key } }
          : {
              kind: "press",
              params: { key, focus: "at" },
              target: targetLocators,
            },
      );
    }
    case "mutate": {
      const { value } = intent;
      if (!options)
        return then({
          kind: "type",
          params: { text: value },
          ...(moves.length === 0 ? { target: targetLocators } : {}),
        });
      const choosing = choosingKeys(options, value);
      if (choosing.kind === "unknown") return choosing;
      return then(
        ...choosing.keys.map((key, index): PlaywrightKeyboardStep => ({
          kind: "press",
          target: targetLocators,
          params: {
            key,
            focus: "at",
            ...(index === choosing.keys.length - 1 && { chooses: value }),
          },
        })),
      );
    }
    default:
      return assertNever(intent, "Unexpected interaction intent");
  }
}
