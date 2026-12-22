// One occurrence table. A parent is a current State occurrence, not a model node.
import type { Ref } from "./executor.ts";
import {
  collectionOf,
  defaultEntryOf,
  journeyOfEntry,
  nodeOf,
  type Id,
  type Model,
  type Node,
} from "./model.ts";

export type OccurrenceId = string;
export type Member = Readonly<{
  collection: Id;
  state: Id;
  ref: Ref;
  key?: string;
}>;
type Location = Readonly<{
  id: OccurrenceId;
  slot: OccurrenceId;
  journey: Id;
  parent?: OccurrenceId | undefined;
  invocation?: true | undefined;
}>;
export type Stay = Location & Readonly<{ vertex: Id; member?: Member }>;
export type UnresolvedEntry = Location &
  Readonly<{ entry: Id; collection: Id }>;
export type Occurrence = Stay | UnresolvedEntry;
export type Frame = Readonly<{ items: readonly Occurrence[]; next: number }>;
export const empty: Frame = { items: [], next: 1 };

const edges = [
  "Transition",
  "ApplicationTransition",
  "AdjacentTransition",
  "CompositionTransition",
  "InvokingTransition",
  "OutgoingTransition",
] as const;
export type Relationship = Node<(typeof edges)[number]>;
export type Offer = Readonly<{
  relationship: Relationship;
  source: OccurrenceId;
  direction?: "forward" | "backward";
}>;

export const isStay = (item: Occurrence): item is Stay => "vertex" in item;
export const staysOf = (frame: Frame) => frame.items.filter(isStay);
export const unresolvedOf = (frame: Frame) =>
  frame.items.filter((item): item is UnresolvedEntry => !isStay(item));
export function occurrenceOf(frame: Frame, id: OccurrenceId): Occurrence {
  const item = frame.items.find((item) => item.id === id);
  if (!item) throw new Error(`${id} is not in the Frame`);
  return item;
}
export function stayOf(frame: Frame, id: OccurrenceId): Stay {
  const item = occurrenceOf(frame, id);
  if (!isStay(item)) throw new Error(`${id} is unresolved`);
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
  a?.collection === b?.collection &&
  a?.state === b?.state &&
  (a?.key !== undefined || b?.key !== undefined
    ? a?.key === b?.key
    : a?.ref === b?.ref);

export function permittedIn(model: Model, frame: Frame): readonly Offer[] {
  return staysOf(frame)
    .filter((stay) => !suspended(frame, stay))
    .flatMap((stay) => {
      const collection = collectionOf(model, stay.vertex);
      const vertex = nodeOf(model, stay.vertex, "State", "CompositeState");
      const local = [
        ...(nodeOf(model, stay.journey, "Journey").transitions ?? []),
        ...(collection?.memberTransitions ?? []),
      ]
        .map((id) => nodeOf(model, id, ...edges))
        .filter(
          (edge) =>
            "from" in edge &&
            (edge.from === stay.vertex || edge.from === collection?.id) &&
            !("fromExit" in edge),
        );
      const entry =
        vertex.type === "State" ? (vertex.toEntryTransitions ?? []) : [];
      return [
        ...local,
        ...entry.map((id) => nodeOf(model, id, ...edges)),
      ].flatMap((relationship): Offer[] => {
        const offer = { relationship, source: stay.id };
        return relationship.type === "AdjacentTransition"
          ? [
              { ...offer, direction: "forward" },
              { ...offer, direction: "backward" },
            ]
          : [offer];
      });
    });
}

// An edit names exactly one affected subtree. Nothing in it interprets a page.
export type Entry = Readonly<{
  journey: Id;
  target: Id;
  parent?: OccurrenceId | undefined;
  invocation?: true | undefined;
  slot?: OccurrenceId | undefined;
  entry?: Id | undefined;
}>;
export type Edit = Readonly<{
  remove?: Occurrence;
  into: Entry;
  retain?: true;
  accepts?: (member: Member) => boolean;
}>;
export type Return = Readonly<{ remove: Occurrence; resume: Stay }>;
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

export function route(model: Model, frame: Frame, offer: Offer): Edit | Return {
  const { relationship: edge } = offer;
  const source = stayOf(frame, offer.source);
  if ("to" in edge) {
    if (model.nodes.get(edge.to)?.type === "JourneyExit") {
      if (!source.invocation || !source.parent)
        throw new Error("Unsupported: exit outside an invocation");
      return { remove: source, resume: stayOf(frame, source.parent) };
    }
    const member = source.member;
    const within =
      member && (edge.to === source.vertex || edge.to === member.collection);
    if (!within && collectionOf(model, edge.to))
      throw new Error("The relationship names a member State without a member");
    const different =
      within &&
      collectionOf(model, source.vertex)?.memberTransitions?.includes(edge.id);
    return {
      remove: source,
      into: {
        ...location(source),
        target: within ? member.collection : edge.to,
        entry: "toEntry" in edge ? edge.toEntry : undefined,
      },
      ...(within &&
        edge.type !== "AdjacentTransition" && {
          accepts: (candidate: Member) =>
            sameMember(candidate, member) !== Boolean(different),
        }),
    };
  }
  if (!edge.toEntry) throw new Error("Unsupported: open destination entry");
  const journey = journeyOfEntry(model, edge.toEntry);
  const target = entryFor(model, journey, edge.toEntry);
  if (edge.type === "InvokingTransition")
    return { into: { ...target, parent: source.id, invocation: true } };
  if (edge.type === "CompositionTransition") {
    const sibling = frame.items.find(
      (item) =>
        item.parent === source.parent &&
        item.journey === journey &&
        !item.invocation,
    );
    if (!source.parent || !sibling)
      throw new Error("Destination is not a sibling");
    return {
      remove: sibling,
      retain: true,
      into: { ...target, ...location(sibling) },
    };
  }
  const chain = lineage(frame, source);
  const invoked = chain.findIndex((item) => item.invocation);
  const outer = invoked < 0 ? chain : chain.slice(0, invoked);
  const removed =
    outer.findLast((item) => item.journey === journey) ?? chain[0]!;
  return {
    remove: removed,
    into: { ...target, parent: removed.parent, invocation: removed.invocation },
  };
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
