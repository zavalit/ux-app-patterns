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

/** Whether two stays are at one State: at the same member inside a collection, at the same vertex outside of one. */
export const sameState = (a: Stay, b: Stay) =>
  a.vertex === b.vertex &&
  ((!a.member && !b.member) || sameMember(a.member, b.member));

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
      const member = source.member;
      const within =
        member &&
        (topology.to === source.vertex || topology.to === member.collection);
      if (!within && collectionOf(model, topology.to))
        throw new RouteError(
          "The relationship names a member State without a member",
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
          target: within ? member.collection : topology.to,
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

// --- Pure Structural Frame Simulation (no browser / no Conditions evaluated) ---

type ExpandedBranch = Readonly<{ items: readonly Occurrence[]; next: number }>;

function structuralExpand(
  model: Model,
  entry: Entry,
  startNext: number,
  resolveCollection?: Readonly<{ collection: Id; state: Id }>,
): readonly ExpandedBranch[] {
  let next = startNext;
  const fresh = () => `o${next++}`;
  const id = fresh();
  const slot = entry.slot ?? fresh();
  const base = {
    id,
    slot,
    journey: entry.journey,
    parent: entry.parent,
    invocation: entry.invocation,
    invokedBy: entry.invokedBy,
  };
  const vertex = describeVertex(model, entry.target);
  let at: Occurrence;
  if (vertex.kind === "collection") {
    if (
      resolveCollection &&
      resolveCollection.collection === vertex.id &&
      vertex.memberStates.includes(resolveCollection.state)
    ) {
      at = { kind: "stay", ...base, vertex: resolveCollection.state };
    } else if (entry.entry) {
      at = {
        kind: "unresolved",
        ...base,
        entry: entry.entry,
        collection: vertex.id,
      };
    } else {
      at = { kind: "stay", ...base, vertex: vertex.memberStates[0]! };
    }
  } else {
    at = { kind: "stay", ...base, vertex: entry.target };
  }

  let branches: ExpandedBranch[] = [{ items: [at], next }];
  if (isStay(at)) {
    for (const childJourney of subjourneysOf(model, at.vertex)) {
      const childEntries = entriesInto(model, childJourney, entry.entry);
      if (!childEntries.length) continue;
      const expanded: ExpandedBranch[] = [];
      for (const branch of branches) {
        for (const childEntry of childEntries) {
          for (const childBranch of structuralExpand(
            model,
            { ...entryFor(model, childJourney, childEntry), parent: at.id },
            branch.next,
            resolveCollection,
          )) {
            expanded.push({
              items: [...branch.items, ...childBranch.items],
              next: childBranch.next,
            });
          }
        }
      }
      branches = expanded;
    }
  }
  return branches;
}

/** Opens a Journey's default entry structurally across all valid subjourney entry branches. */
export function openStructural(model: Model, journey: Id): readonly Frame[] {
  return structuralExpand(model, entryFor(model, journey), 1);
}

/** Structurally resolves one unresolved StateCollection entry to a specific member State. */
export function resolveStructural(
  model: Model,
  frame: Frame,
  unresolved: UnresolvedEntry,
  memberState: Id,
): readonly Frame[] {
  return structuralExpand(
    model,
    {
      ...entryFor(model, unresolved.journey, unresolved.entry),
      parent: unresolved.parent,
      invocation: unresolved.invocation,
      invokedBy: unresolved.invokedBy,
      slot: unresolved.slot,
    },
    frame.next,
    { collection: unresolved.collection, state: memberState },
  ).map((branch) => splice(frame, unresolved, branch.items, branch.next));
}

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

/** Structurally applies one permitted Offer using the Graph's own `route` and `splice`. */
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
  // A current target is retained with everything inside it. Which member of a collection is entered stays open here.
  if (
    plan.retain &&
    plan.remove &&
    isStay(plan.remove) &&
    plan.remove.vertex === plan.into.target
  )
    return { kind: "applied", frames: [frame], route: plan };
  const frames = structuralExpand(model, plan.into, frame.next).map((branch) =>
    splice(frame, plan.remove, branch.items, branch.next),
  );
  return { kind: "applied", frames, route: plan };
}
