// One occurrence table. A parent is a current State occurrence, not a model node.
import type { Ref } from "@ux-app-patterns/execution-model";
import {
  assertNever,
  collectionOf,
  defaultEntryOf,
  directionsOf,
  isExit,
  isMemberTransition,
  journeyOfEntry,
  nodeOf,
  outgoingRelationshipsOf,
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
  ref: Ref;
}>;
type Location = Readonly<{
  id: OccurrenceId;
  slot: OccurrenceId;
  journey: Id;
  parent?: OccurrenceId | undefined;
  invocation?: true | undefined;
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
const suspended = (frame: Frame, item: Stay) =>
  subtree(frame, item.id).some((child) => child !== item && child.invocation);

export const sameMember = (a?: Member, b?: Member) =>
  a?.collection === b?.collection && a?.state === b?.state && a?.ref === b?.ref;

export function permittedIn(model: Model, frame: Frame): readonly Offer[] {
  return staysOf(frame)
    .filter((stay) => !suspended(frame, stay))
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
  slot?: OccurrenceId | undefined;
  entry?: Id | undefined;
}>;
export type MemberPolicy = "same" | "different" | "adjacent";
export type Edit = Readonly<{
  kind: "enter";
  remove?: Occurrence;
  into: Entry;
  retain?: true;
  membership?: MemberPolicy;
}>;
export type Return = Readonly<{
  kind: "resume";
  remove: Occurrence;
  resume: Stay;
}>;
export type Route = Edit | Return;

export function entryFor(
  model: Model,
  journey: Id,
  entry = defaultEntryOf(model, journey),
): Entry {
  return { journey, entry, target: nodeOf(model, entry, "JourneyEntry").state };
}
function location(item: Occurrence) {
  return {
    journey: item.journey,
    parent: item.parent,
    invocation: item.invocation,
    slot: item.slot,
  };
}

export function route(model: Model, frame: Frame, offer: Offer): Route {
  const { relationship: edge } = offer;
  const source = stayOf(frame, offer.source);
  const topology = topologyOf(edge);
  switch (topology.kind) {
    case "local": {
      if (isExit(model, topology.to)) {
        if (!source.invocation || !source.parent)
          throw new Error("Unsupported: exit outside an invocation");
        return {
          kind: "resume",
          remove: source,
          resume: stayOf(frame, source.parent),
        };
      }
      const member = source.member;
      const within =
        member &&
        (topology.to === source.vertex || topology.to === member.collection);
      if (!within && collectionOf(model, topology.to))
        throw new Error(
          "The relationship names a member State without a member",
        );
      const membership: MemberPolicy | undefined = within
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
        throw new Error("Unsupported: open destination entry");
      const journey = journeyOfEntry(model, topology.toEntry);
      const target = entryFor(model, journey, topology.toEntry);
      return {
        kind: "enter",
        into: { ...target, parent: source.id, invocation: true },
      };
    }
    case "compose": {
      if (!topology.toEntry)
        throw new Error("Unsupported: open destination entry");
      const journey = journeyOfEntry(model, topology.toEntry);
      const target = entryFor(model, journey, topology.toEntry);
      const sibling = frame.items.find(
        (item) =>
          item.parent === source.parent &&
          item.journey === journey &&
          !item.invocation,
      );
      if (!source.parent || !sibling)
        throw new Error("Destination is not a sibling");
      return {
        kind: "enter",
        remove: sibling,
        retain: true,
        into: { ...target, ...location(sibling) },
      };
    }
    case "outgoing": {
      if (!topology.toEntry)
        throw new Error("Unsupported: open destination entry");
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
