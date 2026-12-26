// One occurrence table. A parent is a current State occurrence, not a model node.
import type { Locator } from "@ux-app-patterns/execution-model";
import {
  assertNever,
  collectionOf,
  defaultEntryOf,
  describeVertex,
  directionsOf,
  entriesInto,
  entryStateOf,
  isExit,
  isMemberTransition,
  journeyOfEntry,
  outgoingRelationshipsOf,
  subjourneysOf,
  topologyOf,
  type Direction,
  type Id,
  type Model,
  type Relationship,
} from "./model.ts";
export type { Direction, Relationship } from "./model.ts";

export type OccurrenceId = string;

export type Member = Readonly<{
  collection: Id;
  state: Id;
  /** Authored/portable locator identifying this member uniquely within its parent scope. */
  locator: Locator;
  name?: string;
}>;

export type InvocationOrigin = Readonly<{
  invocation: Id;
  source: OccurrenceId;
  stepIndex: number;
}>;

type Location = Readonly<{
  id: OccurrenceId;
  slot: OccurrenceId;
  journey: Id;
  parent?: OccurrenceId | undefined;
  invocation?: true | undefined;
  invokedBy?: InvocationOrigin | undefined;
}>;

export type Stay = Location &
  Readonly<{ kind: "stay"; vertex: Id; member?: Member }>;
export type UnresolvedEntry = Location &
  Readonly<{ kind: "unresolved"; entry: Id; collection: Id }>;
export type Occurrence = Stay | UnresolvedEntry;
export type Frame = Readonly<{ items: readonly Occurrence[]; next: number }>;
export const empty: Frame = { items: [], next: 1 };

export type Offer = Readonly<{
  relationship: Relationship;
  source: OccurrenceId;
  direction?: Direction;
}>;

export const isStay = (item: Occurrence): item is Stay => item.kind === "stay";
export const staysOf = (frame: Frame) => frame.items.filter(isStay);
export const unresolvedOf = (frame: Frame) =>
  frame.items.filter(
    (item): item is UnresolvedEntry => item.kind === "unresolved",
  );

export function occurrenceOf(frame: Frame, id: OccurrenceId): Occurrence {
  const item = frame.items.find((item) => item.id === id);
  if (!item) throw new Error(`${id} is not in the Frame`);
  return item;
}

export function stayOf(frame: Frame, id: OccurrenceId): Stay {
  const item = occurrenceOf(frame, id);
  if (item.kind !== "stay") throw new Error(`${id} is unresolved`);
  return item;
}

export function lineage(frame: Frame, item: Occurrence): readonly Occurrence[] {
  return item.parent
    ? [...lineage(frame, stayOf(frame, item.parent)), item]
    : [item];
}

export function presentationOf(
  frame: Frame,
  id: OccurrenceId,
): readonly Stay[] {
  const chain = lineage(frame, stayOf(frame, id));
  const boundary = chain.findLastIndex((item) => item.invocation);
  return chain.slice(Math.max(0, boundary)).filter(isStay);
}

export const subtree = (frame: Frame, id: OccurrenceId) =>
  frame.items.filter((item) =>
    lineage(frame, item).some((part) => part.id === id),
  );

export const hasInvocation = (frame: Frame) =>
  frame.items.some((item) => item.invocation);

/** Whether an invocation from `item`, or from within it, is still open. */
export const isSuspended = (frame: Frame, item: Stay) =>
  subtree(frame, item.id).some((child) => child !== item && child.invocation);

/** Where `vertex` is experienced. While an invocation suspends it, it is not. */
export const experiencedAt = (frame: Frame, vertex: Id): Stay | undefined =>
  staysOf(frame).find(
    (stay) => stay.vertex === vertex && !isSuspended(frame, stay),
  );

export function locatorKey(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(locatorKey).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${locatorKey(entry)}`).join(",")}}`;
}

export const sameMember = (a?: Member, b?: Member) =>
  a !== undefined &&
  b !== undefined &&
  a.collection === b.collection &&
  a.state === b.state &&
  a.name === b.name &&
  locatorKey(a.locator) === locatorKey(b.locator);

export function permittedIn(model: Model, frame: Frame): readonly Offer[] {
  return staysOf(frame)
    .filter((stay) => !isSuspended(frame, stay))
    .flatMap((stay) => {
      const collection = collectionOf(model, stay.vertex);
      return outgoingRelationshipsOf(
        model,
        stay.journey,
        stay.vertex,
        collection?.id,
      ).flatMap((relationship): Offer[] => {
        const directions = directionsOf(relationship);
        return directions.length
          ? directions.map((direction) => ({
              relationship,
              source: stay.id,
              direction,
            }))
          : [{ relationship, source: stay.id }];
      });
    });
}

// A route names exactly one affected subtree as pure data. Nothing in it interprets a page.
export type Entry = Readonly<{
  journey: Id;
  target: Id;
  parent?: OccurrenceId | undefined;
  invocation?: true | undefined;
  invokedBy?: InvocationOrigin | undefined;
  slot?: OccurrenceId | undefined;
  entry?: Id | undefined;
}>;
export type MemberConstraint = "same" | "different" | "adjacent";
export type Edit = Readonly<{
  kind: "enter";
  remove?: Occurrence;
  into: Entry;
  retain?: true;
  membership?: MemberConstraint;
}>;
export type Return = Readonly<{
  kind: "resume";
  remove: Occurrence;
  resume: Stay;
  exit: Id;
  invokedBy?: InvocationOrigin | undefined;
}>;
export type Route = Edit | Return;

export function entryFor(
  model: Model,
  journey: Id,
  entry = defaultEntryOf(model, journey),
): Entry {
  return { journey, entry, target: entryStateOf(model, entry) };
}

function location(item: Occurrence) {
  return {
    journey: item.journey,
    parent: item.parent,
    invocation: item.invocation,
    invokedBy: item.invokedBy,
    slot: item.slot,
  };
}

export class RouteError extends Error {
  override readonly name = "RouteError";
}

export function route(
  model: Model,
  frame: Frame,
  offer: Offer,
  stepIndex = 0,
): Route {
  const { relationship: edge } = offer;
  const source = stayOf(frame, offer.source);
  const topology = topologyOf(edge);
  switch (topology.kind) {
    case "local": {
      if (isExit(model, topology.to)) {
        if (!source.invocation || !source.parent)
          throw new RouteError("Unsupported: exit outside an invocation");
        return {
          kind: "resume",
          remove: source,
          resume: stayOf(frame, source.parent),
          exit: topology.to,
          ...(source.invokedBy ? { invokedBy: source.invokedBy } : {}),
        };
      }
      const collection = collectionOf(model, source.vertex)?.id;
      const within =
        collection !== undefined &&
        (topology.to === source.vertex || topology.to === collection);
      if (!within && collectionOf(model, topology.to))
        throw new RouteError(
          "The relationship names a member State from outside its collection",
        );
      const membership: MemberConstraint | undefined = within
        ? offer.direction !== undefined
          ? "adjacent"
          : isMemberTransition(model, source.vertex, edge.id)
            ? "different"
            : "same"
        : undefined;
      return {
        kind: "enter",
        remove: source,
        into: {
          ...location(source),
          target: within ? collection : topology.to,
          entry: topology.toEntry,
        },
        ...(membership !== undefined && { membership }),
      };
    }
    case "invoke": {
      if (!topology.toEntry)
        throw new RouteError("Unsupported: open destination entry");
      const journey = journeyOfEntry(model, topology.toEntry);
      const target = entryFor(model, journey, topology.toEntry);
      return {
        kind: "enter",
        into: {
          ...target,
          parent: source.id,
          invocation: true,
          invokedBy: {
            invocation: edge.id,
            source: source.id,
            stepIndex,
          },
        },
      };
    }
    case "compose": {
      if (!topology.toEntry)
        throw new RouteError("Unsupported: open destination entry");
      const journey = journeyOfEntry(model, topology.toEntry);
      const target = entryFor(model, journey, topology.toEntry);
      const sibling = frame.items.find(
        (item) =>
          item.parent === source.parent &&
          item.journey === journey &&
          !item.invocation,
      );
      if (!source.parent || !sibling)
        throw new RouteError("Destination is not a sibling");
      return {
        kind: "enter",
        remove: sibling,
        retain: true,
        into: { ...target, ...location(sibling) },
      };
    }
    case "outgoing": {
      if (!topology.toEntry)
        throw new RouteError("Unsupported: open destination entry");
      const journey = journeyOfEntry(model, topology.toEntry);
      const target = entryFor(model, journey, topology.toEntry);
      const chain = lineage(frame, source);
      const invoked = chain.findIndex((item) => item.invocation);
      const outer = invoked < 0 ? chain : chain.slice(0, invoked);
      const removed =
        outer.findLast((item) => item.journey === journey) ?? chain[0]!;
      return {
        kind: "enter",
        remove: removed,
        into: {
          ...target,
          parent: removed.parent,
          invocation: removed.invocation,
          invokedBy: removed.invokedBy,
        },
      };
    }
    default:
      return assertNever(topology, "Unexpected topology");
  }
}

export function splice(
  frame: Frame,
  removed: Occurrence | undefined,
  added: readonly Occurrence[],
  next: number,
): Frame {
  const gone = removed
    ? new Set(subtree(frame, removed.id))
    : new Set<Occurrence>();
  const kept = frame.items.filter((item) => !gone.has(item));
  const index = removed ? frame.items.indexOf(removed) : kept.length;
  return {
    next,
    items: [...kept.slice(0, index), ...added, ...kept.slice(index)],
  };
}

/** How an unresolved entry is resolved: it is entered again, where it waits. */
export const resolutionOf = (model: Model, waiting: UnresolvedEntry): Edit => ({
  kind: "enter",
  remove: waiting,
  into: {
    ...entryFor(model, waiting.journey, waiting.entry),
    ...location(waiting),
  },
});

// --- What a route establishes. Recognition finds one arrival on the page; a search without a page takes each. ---

export type Arrival =
  /** What was there stays, with everything inside it. */
  | Readonly<{ kind: "current"; stay: Stay }>
  | Readonly<{ kind: "state"; vertex: Id }>
  /** `member` is known only where a page was looked at. */
  | Readonly<{ kind: "member"; state: Id; member?: Member }>
  /** Members are shown, and which of them is current is chosen next. */
  | Readonly<{ kind: "open"; collection: Id; entry: Id }>;

/** Everything that `plan` can establish where it leads, by the Graph alone. */
export function arrivalsAt(
  model: Model,
  { into, remove, retain, membership }: Edit,
): readonly Arrival[] {
  const from = remove && isStay(remove) ? remove : undefined;
  const at = (vertex: Id): Arrival =>
    retain && from?.vertex === vertex
      ? { kind: "current", stay: from }
      : { kind: "state", vertex };
  const target = describeVertex(model, into.target);
  if (target.kind !== "collection") return [at(target.id)];

  const members = target.memberStates.map((state): Arrival => ({
    kind: "member",
    state,
  }));
  if (from && membership === "same")
    return [{ kind: "member", state: from.vertex }];
  if (membership) return members;
  const none = target.emptyState !== undefined ? [at(target.emptyState)] : [];
  // Where a member of this collection was current, it stays or another one is current at once. That is never left open.
  if (from && target.memberStates.includes(from.vertex))
    return [
      ...(retain ? [{ kind: "current" as const, stay: from }] : []),
      ...members,
      ...none,
    ];
  return [
    ...(into.entry
      ? [{ kind: "open" as const, collection: target.id, entry: into.entry }]
      : members),
    ...none,
  ];
}

/** The occurrence that `arrival` is, where `into` leads. */
export function occupy(
  into: Entry,
  arrival: Arrival,
  fresh: () => OccurrenceId,
): Occurrence {
  if (arrival.kind === "current") return arrival.stay;
  const { journey, parent, invocation, invokedBy } = into;
  const id = fresh();
  const slot = into.slot ?? fresh();
  const place = { id, slot, journey, parent, invocation, invokedBy };
  switch (arrival.kind) {
    case "state":
      return { kind: "stay", ...place, vertex: arrival.vertex };
    case "member":
      return {
        kind: "stay",
        ...place,
        vertex: arrival.state,
        ...(arrival.member && { member: arrival.member }),
      };
    case "open":
      return {
        kind: "unresolved",
        ...place,
        entry: arrival.entry,
        collection: arrival.collection,
      };
    default:
      return assertNever(arrival, "Unexpected arrival");
  }
}

/** The child Journeys that begin at `at`, each with the entries it can begin with. `via` is the entry that led to `at`. */
export const childEntriesOf = (
  model: Model,
  at: Occurrence,
  via: Id | undefined,
): readonly Readonly<{ journey: Id; entries: readonly Entry[] }>[] =>
  isStay(at)
    ? subjourneysOf(model, at.vertex).map((journey) => ({
        journey,
        entries: entriesInto(model, journey, via).map((entry) => ({
          ...entryFor(model, journey, entry),
          parent: at.id,
        })),
      }))
    : [];

type Branch = Readonly<{ items: readonly Occurrence[]; next: number }>;

/** `arrival` with everything inside it, once for every way to enter its child Journeys. */
function branchesOf(
  model: Model,
  into: Entry,
  arrival: Arrival,
  start: number,
): readonly Branch[] {
  let next = start;
  const at = occupy(into, arrival, () => `o${next++}`);
  let branches: readonly Branch[] = [{ items: [at], next }];
  for (const { entries } of childEntriesOf(model, at, into.entry)) {
    const children = entries.flatMap((child) =>
      arrivalsAt(model, { kind: "enter", into: child }).map((inside) => ({
        child,
        inside,
      })),
    );
    branches = branches.flatMap((before) =>
      children.flatMap(({ child, inside }) =>
        branchesOf(model, child, inside, before.next).map((branch) => ({
          items: [...before.items, ...branch.items],
          next: branch.next,
        })),
      ),
    );
  }
  return branches;
}

const framesAfter = (
  model: Model,
  frame: Frame,
  plan: Edit,
  arrivals: readonly Arrival[] = arrivalsAt(model, plan),
): readonly Frame[] =>
  arrivals.flatMap((arrival) =>
    arrival.kind === "current"
      ? [frame]
      : branchesOf(model, plan.into, arrival, frame.next).map(
          ({ items, next }) => splice(frame, plan.remove, items, next),
        ),
  );

/** Every Frame in which a Journey can open. */
export const openStructural = (model: Model, journey: Id): readonly Frame[] =>
  framesAfter(model, empty, { kind: "enter", into: entryFor(model, journey) });

/** Every Frame in which `memberState` is chosen where `unresolved` waits. */
export const resolveStructural = (
  model: Model,
  frame: Frame,
  unresolved: UnresolvedEntry,
  memberState: Id,
): readonly Frame[] =>
  framesAfter(model, frame, resolutionOf(model, unresolved), [
    { kind: "member", state: memberState },
  ]);

/**
 * Order-invariant structural key for deduplicating Frames during graph search.
 * An invocation counts with its Transition and invoking State, because they decide what its return resumes.
 * An unresolved entry counts with its JourneyEntry, because that decides which child entries it can establish.
 * Occurrence ids and step indexes stay out, because they differ between structurally equal Frames.
 */
export function frameKey(frame: Frame): string {
  const originOf = (item: Occurrence) =>
    item.invocation
      ? `${item.invokedBy?.invocation ?? ""}@${item.parent ? stayOf(frame, item.parent).vertex : ""}`
      : "";
  const parts = frame.items
    .map((item) =>
      isStay(item)
        ? `s:${item.journey}:${item.vertex}:${originOf(item)}`
        : `u:${item.journey}:${item.collection}:${item.entry}:${originOf(item)}`,
    )
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(parts);
}

export type CollectionPresence =
  | Readonly<{ kind: "unresolved"; entry: UnresolvedEntry }>
  | Readonly<{ kind: "established"; stay: Stay }>
  | Readonly<{ kind: "absent" }>;

/** Reports whether a StateCollection is unresolved, established at a member Stay, or absent in `frame`. */
export function collectionPresence(
  frame: Frame,
  collection: Id,
): CollectionPresence {
  const waiting = unresolvedOf(frame).find(
    (entry) => entry.collection === collection,
  );
  if (waiting) return { kind: "unresolved", entry: waiting };
  const established = staysOf(frame).find(
    (stay) => stay.member?.collection === collection,
  );
  if (established) return { kind: "established", stay: established };
  return { kind: "absent" };
}

export type StructuralStep =
  | Readonly<{ kind: "applied"; frames: readonly Frame[]; route: Route }>
  | Readonly<{ kind: "inapplicable"; reason: string }>;

/** Every Frame to which one permitted Offer can lead. */
export function applyStructural(
  model: Model,
  frame: Frame,
  offer: Offer,
): StructuralStep {
  let plan: Route;
  try {
    plan = route(model, frame, offer);
  } catch (error) {
    if (error instanceof RouteError)
      return { kind: "inapplicable", reason: error.message };
    throw error;
  }
  if (plan.kind === "resume") {
    return {
      kind: "applied",
      frames: [splice(frame, plan.remove, [], frame.next)],
      route: plan,
    };
  }
  return {
    kind: "applied",
    frames: framesAfter(model, frame, plan),
    route: plan,
  };
}
