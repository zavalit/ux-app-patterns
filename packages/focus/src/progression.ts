// Pure focus progression and container-opener history owned strictly by packages/focus.
// Depends only on @ux-app-patterns/execution-model, @ux-app-patterns/executor-playwright/contract, and ./tree.ts.
import { contract } from "@ux-app-patterns/execution-model";
import type {
  RecognizedObject,
  RecognizedStructure,
  RecognizedSurface,
  RecognizedWidget,
} from "@ux-app-patterns/executor-playwright/contract";
import { containersAround, openContainers } from "./tree.ts";

/** Composite widget enriched with the chain of openers that revealed it. */
export type FocusWidget = RecognizedWidget &
  Readonly<{ openers: readonly RecognizedObject[] }>;

export type FocusStop =
  Readonly<{ kind: "object"; object: RecognizedObject }> | FocusWidget;

/** Surface enriched with the chain of openers that revealed it. */
export type FocusSurface = Omit<RecognizedSurface, "stops"> &
  Readonly<{
    stops: readonly FocusStop[];
    openers: readonly RecognizedObject[];
  }>;

export type FocusStructure = Readonly<{
  surfaces: readonly [FocusSurface, ...FocusSurface[]];
}>;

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
      before: FocusStructure;
    }>;

/** Explicit immutable canonical progression value threaded across interactions by the caller. */
export type CanonicalProgression = Readonly<{
  end: CanonicalEnd;
  openers: Readonly<Record<string, readonly RecognizedObject[]>>;
}>;

export const initialCanonicalProgression: CanonicalProgression = Object.freeze({
  end: { kind: "entry" },
  openers: Object.freeze({}),
});

export const focusContextContract = contract<FocusContext>(
  "@ux-app-patterns/focus/context/v1",
);

/** Shared focus-navigation context prepared once per step for ordered canonical materialisers. */
export type FocusContext = Readonly<{
  readonly kind: typeof focusContextContract.id;
  target: RecognizedObject;
  structure: FocusStructure;
  start: ExpectedStart;
}>;

export function expectFocusContext(value: unknown): FocusContext {
  if (
    typeof value === "object" &&
    value !== null &&
    (value as Readonly<{ kind?: unknown }>).kind === focusContextContract.id
  )
    return value as FocusContext;
  throw new Error(
    `Expected prepared context ${focusContextContract.id}; ensure a compatible canonical preparer is configured`,
  );
}

export function progressionOf(value: unknown): CanonicalProgression {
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

/** Purely enriches a raw recognized DOM structure with container openers derived from prior progression. */
export function enrichStructure(
  raw: RecognizedStructure,
  progression: CanonicalProgression,
): Readonly<{
  structure: FocusStructure;
  openers: Readonly<Record<string, readonly RecognizedObject[]>>;
}> {
  const openers: Record<string, readonly RecognizedObject[]> = {
    ...progression.openers,
  };
  if (progression.end.kind === "interaction") {
    const { before, target } = progression.end;
    const previousOpen = openContainers(before);
    const openedBy = [
      target,
      ...containersAround(before, target.key).flatMap(
        ({ openers: items }) => items,
      ),
    ];
    for (const container of openContainers(raw)) {
      if (!previousOpen.has(container)) openers[container] = openedBy;
    }
  }
  const stampStop = (stop: RecognizedSurface["stops"][number]): FocusStop =>
    stop.kind === "widget"
      ? { ...stop, openers: openers[stop.container.key] ?? [] }
      : stop;
  const stampSurface = (surface: RecognizedSurface): FocusSurface => ({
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
