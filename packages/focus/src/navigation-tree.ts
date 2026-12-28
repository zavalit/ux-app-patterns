// Pure WAI-ARIA focus-tree canonical materialiser (`@ux-app-patterns/focus/navigation-tree`).
// Depends strictly on @ux-app-patterns/execution-model and @ux-app-patterns/executor-playwright/contract.
// Never reads live focus or execution failures: derives intended steps solely from FocusStructure + ExpectedStart.
import type {
  CanonicalMaterialiser,
  CanonicalMaterialiserPlugin,
  CanonicalOutcome,
  InteractionIntent,
  Locator,
} from "@ux-app-patterns/execution-model";
import {
  playwrightContract,
  type PlaywrightPlatform,
  type PlaywrightReadPlatform,
  type RecognizedObject,
  type RecognizedStop,
  type RecognizedSurface,
  type RecognizedWidget,
} from "@ux-app-patterns/executor-playwright/contract";
import { holdsUser, moveKeys, type MoveKind } from "./keys.ts";
import {
  enrichStructure,
  expectFocusContext,
  focusContextContract,
  progressionOf,
  type CanonicalEnd,
  type ExpectedStart,
  type FocusStructure,
} from "./progression.ts";
import {
  activeSurface,
  buildPhysicalSteps,
  containersAround,
  describeObject,
  findObject,
  objectsOf,
  openContainers,
  widgetsOf,
} from "./tree.ts";

export {
  enrichStructure,
  focusContextContract,
  initialCanonicalProgression,
  type CanonicalEnd,
  type CanonicalProgression,
  type ExpectedStart,
  type FocusContext,
  type FocusStop,
  type FocusStructure,
  type FocusSurface,
  type FocusWidget,
} from "./progression.ts";

const describeSurface = ({ container }: RecognizedSurface): string =>
  container.role === "document"
    ? "the document"
    : `the open ${describeObject(container)}`;

const entryItem = ({
  items,
  current,
}: RecognizedWidget): RecognizedObject | undefined =>
  items.find(({ key }) => key === current) ?? items[0];

const repeat = (kind: MoveKind, count: number): MoveKind[] =>
  Array.from({ length: count }, () => kind);

type MovesResult =
  | Readonly<{ kind: "moves"; moveKinds: readonly MoveKind[] }>
  | Readonly<{ kind: "unknown"; reason: string }>;

const positionOf = (
  order: readonly RecognizedStop[],
  { key }: RecognizedObject,
): number =>
  order.findIndex((stop) =>
    objectsOf(stop).some((object) => object.key === key),
  );

const isLanding = (stop: RecognizedStop): boolean =>
  objectsOf(stop).some(({ focus }) => focus === "stop");

function stopMoves(
  order: readonly RecognizedStop[],
  from: number,
  to: number,
  target: RecognizedObject,
): MovesResult {
  if (from === to) return { kind: "moves", moveKinds: [] };
  const arrival = order[to]!;
  if (arrival.kind === "object" && arrival.object.focus === "programmatic")
    return {
      kind: "unknown",
      reason: `${describeObject(target)} is taken out of the focus order with tabindex="-1"`,
    };
  if (arrival.kind === "object" && arrival.object.focus === "none")
    return {
      kind: "unknown",
      reason: `${describeObject(target)} is not a control, so it has no place in the focus order`,
    };
  const forward = from < to;
  const crossed = (
    forward ? order.slice(from + 1, to) : order.slice(to + 1, from)
  ).filter(isLanding);
  return {
    kind: "moves",
    moveKinds: repeat(
      forward ? "nextStop" : "previousStop",
      crossed.length + 1,
    ),
  };
}

function itemMoves(
  { items, container }: RecognizedWidget,
  from: RecognizedObject,
  target: RecognizedObject,
): MovesResult {
  const start = items.findIndex(({ key }) => key === from.key);
  const end = items.findIndex(({ key }) => key === target.key);
  if (start < 0 || end < 0)
    return {
      kind: "unknown",
      reason: `${describeObject(container)} is a composite widget, so the item to move ${start < 0 ? "from" : "to"} is not known`,
    };
  return {
    kind: "moves",
    moveKinds: repeat(
      start < end ? "nextItem" : "previousItem",
      Math.abs(end - start),
    ),
  };
}

function widgetMoves(
  order: readonly RecognizedStop[],
  from: number,
  to: number,
  target: RecognizedObject,
  widget: RecognizedWidget,
  origin?: RecognizedObject,
): MovesResult {
  if (from === to && origin) return itemMoves(widget, origin, target);
  const approach = stopMoves(order, from, to, target);
  if (approach.kind === "unknown") return approach;
  const inside = itemMoves(
    widget,
    entryItem(widget) ?? widget.container,
    target,
  );
  if (inside.kind === "unknown") return inside;
  return {
    kind: "moves",
    moveKinds: [...approach.moveKinds, ...inside.moveKinds],
  };
}

function initialFocus(surface: RecognizedSurface): ExpectedStart {
  const autofocus = surface.autofocus
    ? findObject(surface, surface.autofocus)
    : undefined;
  if (autofocus) return { kind: "object", object: autofocus };
  if (surface.container.role === "document") return { kind: "document" };
  const first = surface.stops.find(isLanding);
  if (!first) return { kind: "object", object: surface.container };
  return {
    kind: "object",
    object:
      first.kind === "object"
        ? first.object
        : (entryItem(first) ?? first.container),
  };
}

function openerAfterClose(
  end: Extract<CanonicalEnd, { kind: "interaction" }>,
  structure: FocusStructure,
): ExpectedStart {
  const open = openContainers(structure);
  const closed = containersAround(end.before, end.target.key).filter(
    ({ container }) => !open.has(container.key),
  );
  const surface = activeSurface(structure);
  const found = closed
    .flatMap(({ openers }) => openers)
    .map(({ key }) => findObject(surface, key))
    .find((object): object is RecognizedObject => object !== undefined);
  if (found) return { kind: "object", object: found };
  const cause = closed.length
    ? `${describeObject(closed[0]!.container)} closed, and what opened it is not there any more`
    : `${describeObject(end.target)} is not there any more`;
  return { kind: "unknown", reason: cause };
}

export function startAfter(
  end: CanonicalEnd,
  structure: FocusStructure,
): ExpectedStart {
  const surface = activeSurface(structure);
  const before = end.kind === "entry" ? undefined : openContainers(end.before);
  if (end.kind === "entry" || !before?.has(surface.container.key))
    return initialFocus(surface);
  const menu = widgetsOf(surface).find(
    ({ container }) => holdsUser(container.role) && !before.has(container.key),
  );
  if (menu)
    return { kind: "object", object: entryItem(menu) ?? menu.container };
  const acted = findObject(surface, end.target.key);
  return acted
    ? { kind: "object", object: acted }
    : openerAfterClose(end, structure);
}

export type NavigationRequest = Readonly<{
  target: RecognizedObject;
  targetLocators: readonly Locator[];
  intent: InteractionIntent;
  start: ExpectedStart;
  structure: FocusStructure;
}>;

export function deriveNavigationSteps({
  target,
  targetLocators,
  intent,
  start,
  structure,
}: NavigationRequest): CanonicalOutcome {
  const surface = activeSurface(structure);
  if (!findObject(surface, target.key)) {
    return {
      kind: "unknown",
      reason: `${describeObject(target)} is not on ${describeSurface(surface)}, where the user is`,
    };
  }
  if (start.kind === "unknown") return start;
  const order = surface.stops;
  const from =
    start.kind === "document" || start.object.key === surface.container.key
      ? -1
      : positionOf(order, start.object);
  if (
    start.kind === "object" &&
    from < 0 &&
    start.object.key !== surface.container.key
  ) {
    return {
      kind: "unknown",
      reason: `expected start ${describeObject(start.object)} is not on ${describeSurface(surface)}`,
    };
  }
  const to = positionOf(order, target);
  const left = from < 0 ? undefined : order[from];
  if (from !== to && left?.kind === "widget" && holdsUser(left.container.role))
    return {
      kind: "unknown",
      reason: `${describeObject(target)} is outside the open ${describeObject(left.container)}, which closes when it is left`,
    };
  const arrival = order[to]!;
  const moves =
    arrival.kind === "object"
      ? stopMoves(order, from, to, target)
      : widgetMoves(
          order,
          from,
          to,
          target,
          arrival,
          start.kind === "object" ? start.object : undefined,
        );
  if (moves.kind === "unknown") return moves;
  const built = buildPhysicalSteps(
    moves.moveKinds.map((kind) => moveKeys[kind].key),
    target,
    targetLocators,
    intent,
  );
  if (
    intent.kind === "reach" &&
    built.kind === "steps" &&
    !built.steps.length
  ) {
    return {
      kind: "unknown",
      reason: `${describeObject(target)} is already the expected start, so no reach move can be derived`,
    };
  }
  return built;
}

export const navigationTreeMaterialiser: CanonicalMaterialiser<PlaywrightReadPlatform> =
  Object.freeze({
    providesContext: focusContextContract,
    requiresContext: focusContextContract,

    async prepare(observation, target, progression) {
      if (!observation.recognizeTarget)
        throw new Error(
          "Playwright observation platform does not expose target structure recognition",
        );
      const prev = progressionOf(progression);
      const observed = await observation.recognizeTarget(target.locators);
      const { structure, openers } = enrichStructure(observed.structure, prev);
      const start = startAfter(prev.end, structure);
      return {
        context: {
          kind: focusContextContract.id,
          target: observed.target,
          structure,
          start,
        },
        progression: {
          end: {
            kind: "interaction",
            target: observed.target,
            before: structure,
          },
          openers,
        },
      };
    },

    derive({ target, intent, context }) {
      const prepared = expectFocusContext(context);
      return deriveNavigationSteps({
        target: prepared.target,
        targetLocators: target.locators,
        intent,
        start: prepared.start,
        structure: prepared.structure,
      });
    },
  });

export const navigationTreeMaterialiserPlugin: CanonicalMaterialiserPlugin<PlaywrightPlatform> =
  {
    kind: "materialiser",
    role: "canonical",
    platformContract: playwrightContract,
    requiredInputModes: ["keyboard"],
    create(options) {
      const unknown = Object.keys(options);
      if (unknown.length)
        throw new Error(
          `Canonical materialiser focus/navigation-tree: unknown options ${unknown.join(", ")}`,
        );
      return navigationTreeMaterialiser;
    },
  };

export default navigationTreeMaterialiserPlugin;
