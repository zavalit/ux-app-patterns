// The Frame: an immutable tree of what is current. A Journey occurrence is at one stay; a stay at a CompositeState holds
// its child Journeys, and a stay that invoked a Journey holds that occurrence. Leaving a stay therefore leaves everything
// inside it, and nothing here reads a page.
import {
  isOf,
  journeyOfEntry,
  nodeOf,
  nodesOf,
  vertexOf,
  type Id,
  type Model,
  type Node,
  type NodeType,
} from "./model.ts";

/** Names one Journey occurrence or one stay. Never reused within a path. */
export type OccurrenceId = string;

/** What was observed of an object that a binding recognized. It describes the object and never refers to it. */
export type RecognizedObject = Readonly<{
  binding: Id;
  role?: string;
  name?: string;
  /** The instance key, where the binding declares what supplies one. */
  key?: string;
}>;

/**
 * How a member of a StateCollection can be recognized again within the occurrence that holds it. It says nothing about
 * the application's own object, nor about members of another occurrence.
 */
export type Member = Readonly<{
  collection: Id;
  objects: readonly RecognizedObject[];
  /** Its place in the order in which the collection is presented. */
  position: Readonly<{ index: number; of: number }>;
}>;

export type Stay = Readonly<{
  id: OccurrenceId;
  /** A State or CompositeState, never a StateCollection. */
  vertex: Id;
  member?: Member;
  children: readonly JourneyOccurrence[];
  /** The Journey this stay invoked. The stay is suspended while it is here. */
  invoked?: JourneyOccurrence;
}>;

/** An entry of a StateCollection that offers several members, none of which is established yet. It is not a stay. */
export type Arrival = Readonly<{ entry: Id; collection: Id }>;

export type JourneyOccurrence = Readonly<{
  id: OccurrenceId;
  journey: Id;
  at: Stay | Arrival;
}>;

/** A Journey occurrence that is at a stay. */
export type Occupied = JourneyOccurrence & Readonly<{ at: Stay }>;

export type Frame = Readonly<{ root: JourneyOccurrence; next: number }>;

/** What was established at a destination, before it has occurrences. */
export type Place = Readonly<{
  vertex: Id;
  member?: Member;
  children: readonly Readonly<{ journey: Id; at: Place | Arrival }>[];
}>;

const relationshipTypes = [
  "Transition",
  "ApplicationTransition",
  "AdjacentTransition",
  "CompositionTransition",
  "InvokingTransition",
  "OutgoingTransition",
] as const satisfies readonly NodeType[];

export type Relationship = Node<(typeof relationshipTypes)[number]>;

export type Direction = "forward" | "backward";

/** A relationship the Graph permits from a current stay. */
export type Offer = Readonly<{
  relationship: Relationship;
  source: OccurrenceId;
  /** Which of its two movements, for an AdjacentTransition. */
  direction?: Direction;
}>;

/** What a relationship enters, or the exit it reaches. */
export type Destination =
  | Readonly<{ exit: Id }>
  | Readonly<{
      vertex: Id;
      toEntry?: Id;
      /** The member that is entered, when it is known in advance. */
      member?: Member;
      /** The member a member transition leaves. */
      other?: Member;
    }>;

/** A Journey occurrence with the ones it lies within, outermost first. */
export type Position<T extends JourneyOccurrence = Occupied> = Readonly<{
  journey: T;
  within: readonly Occupied[];
}>;

const isOccupied = (journey: JourneyOccurrence): journey is Occupied =>
  "vertex" in journey.at;

function occurrencesFrom(
  journey: JourneyOccurrence,
  within: readonly Occupied[],
): readonly Position<JourneyOccurrence>[] {
  if (!isOccupied(journey)) return [{ journey, within }];
  const { children, invoked } = journey.at;
  return [
    { journey, within },
    ...[...children, ...(invoked ? [invoked] : [])].flatMap((child) =>
      occurrencesFrom(child, [...within, journey]),
    ),
  ];
}

/** Every Journey occurrence of the Frame, containing ones first. */
export const occurrencesOf = (
  frame: Frame,
): readonly Position<JourneyOccurrence>[] => occurrencesFrom(frame.root, []);

const isAtStay = (
  position: Position<JourneyOccurrence>,
): position is Position => isOccupied(position.journey);

/** Those that are at a stay. */
export const positionsOf = (frame: Frame): readonly Position[] =>
  occurrencesOf(frame).filter(isAtStay);

export function positionAt(frame: Frame, stay: OccurrenceId): Position {
  const found = positionsOf(frame).find(
    ({ journey }) => journey.at.id === stay,
  );
  if (!found) throw new Error(`${stay} is not in the Frame`);
  return found;
}

/** A stay that invoked a Journey, or contains one that did, takes no relationship until the invocation ends. */
export const isRetaining = (at: Stay | Arrival): boolean =>
  "vertex" in at &&
  (at.invoked !== undefined || at.children.some(({ at }) => isRetaining(at)));

/** Whether what was observed of two objects does not tell them apart. A declared instance key decides alone. */
export const isAlike = (
  one: RecognizedObject,
  other: RecognizedObject,
): boolean =>
  one.binding === other.binding &&
  one.key === other.key &&
  (one.key !== undefined ||
    (one.role === other.role && one.name === other.name));

/** Whether what was observed of two members of one collection does not tell them apart. */
export const areAlike = (one: Member, other: Member): boolean =>
  one.collection === other.collection &&
  one.objects.length === other.objects.length &&
  one.objects.every((object) =>
    other.objects.some((item) => isAlike(object, item)),
  );

/**
 * The one of `candidates` that is `member`. Those that nothing observed tells apart are told apart by their place, as
 * long as the collection still has as many members. A declared instance key has to do so by itself.
 */
export function memberAmong<T extends Readonly<{ member: Member }>>(
  candidates: readonly T[],
  member: Member,
): T | undefined {
  const alike = candidates.filter((item) => areAlike(item.member, member));
  if (alike.length < 2) return alike[0];
  if (member.objects.some(({ key }) => key !== undefined)) return undefined;
  const { index, of } = member.position;
  return alike.find(
    ({ member: { position } }) =>
      position.index === index && position.of === of,
  );
}

export const collectionOf = (model: Model, vertex: Id) =>
  nodesOf(model, "StateCollection").find(({ memberState }) =>
    memberState.includes(vertex),
  );

const isMemberTransition = (model: Model, { id }: Relationship) =>
  nodesOf(model, "StateCollection").some(({ memberTransitions }) =>
    memberTransitions?.includes(id),
  );

/** The relationships the Graph declares out of where `journey` is. */
function declaredAt(model: Model, { journey, at }: Occupied) {
  const vertex = vertexOf(model, at.vertex);
  const collection = collectionOf(model, at.vertex);
  const local = [
    ...(nodeOf(model, journey, "Journey").transitions ?? []),
    ...(collection?.memberTransitions ?? []),
  ]
    .map((id) => nodeOf(model, id, ...relationshipTypes))
    .filter(
      (edge) =>
        "from" in edge &&
        (edge.from === at.vertex || edge.from === collection?.id) &&
        !("fromExit" in edge),
    );
  const entering = isOf(vertex, ["State"])
    ? (vertex.toEntryTransitions ?? [])
    : [];
  return [
    ...local,
    ...entering.map((id) => nodeOf(model, id, ...relationshipTypes)),
  ];
}

/** Every relationship the Graph permits in `frame`. Conditions are not evaluated here. */
export const offersOf = (model: Model, frame: Frame): readonly Offer[] =>
  positionsOf(frame)
    .filter(({ journey }) => !isRetaining(journey.at))
    .flatMap(({ journey }) =>
      declaredAt(model, journey).flatMap((relationship): readonly Offer[] => {
        const offer = { relationship, source: journey.at.id };
        return relationship.type === "AdjacentTransition"
          ? [
              { ...offer, direction: "forward" },
              { ...offer, direction: "backward" },
            ]
          : [offer];
      }),
    );

/** What `offer` enters. Which member is a neighbor is not in the model, so adjacency has no answer here. */
export function destinationOf(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
): Destination {
  if (relationship.type === "AdjacentTransition")
    throw new Error(
      `The model does not name the neighbor ${relationship.id} enters`,
    );
  const { toEntry } = relationship;
  if (!("to" in relationship)) {
    if (toEntry === undefined)
      throw new Error(`Unsupported: ${relationship.id} selects its entry`);
    return { vertex: nodeOf(model, toEntry, "JourneyEntry").state };
  }
  const { to } = relationship;
  if (nodesOf(model, "JourneyExit").some(({ id }) => id === to))
    return { exit: to };
  const { vertex, member } = positionAt(frame, source).journey.at;
  const selecting = toEntry === undefined ? {} : { toEntry };
  if (member && isMemberTransition(model, relationship))
    return { vertex: member.collection, other: member, ...selecting };
  return {
    vertex: to,
    ...(member && to === vertex ? { member } : {}),
    ...selecting,
  };
}

const allocator = (next: number) => {
  let allocated = next;
  return {
    id: (): OccurrenceId => `o${allocated++}`,
    next: () => allocated,
  };
};
type Allocator = ReturnType<typeof allocator>;

function occupy(place: Place | Arrival, fresh: Allocator): Stay | Arrival {
  if (!("vertex" in place)) return place;
  const { children, ...rest } = place;
  return {
    id: fresh.id(),
    ...rest,
    children: children.map(({ journey, at }) => begin(journey, at, fresh)),
  };
}

const begin = (
  journey: Id,
  at: Place | Arrival,
  fresh: Allocator,
): JourneyOccurrence => ({
  id: fresh.id(),
  journey,
  at: occupy(at, fresh),
});

/** `tree` with the occurrence `replaced` exchanged. Everything beside the way there is kept as it is. */
function exchange(
  tree: JourneyOccurrence,
  replaced: JourneyOccurrence,
  replacement: JourneyOccurrence,
): JourneyOccurrence {
  if (tree === replaced) return replacement;
  if (!isOccupied(tree)) return tree;
  const { children, invoked } = tree.at;
  const at = {
    ...tree.at,
    children: children.map((child) => exchange(child, replaced, replacement)),
    ...(invoked && { invoked: exchange(invoked, replaced, replacement) }),
  };
  const kept =
    at.invoked === invoked &&
    at.children.every((child, index) => child === children[index]);
  return kept ? tree : { ...tree, at };
}

export function openFrame(journey: Id, at: Place | Arrival): Frame {
  const fresh = allocator(1);
  return { root: begin(journey, at, fresh), next: fresh.next() };
}

/** Whether `occurrence` is a Journey that has only arrived at a collection. */
export const isArriving = (frame: Frame, occurrence: OccurrenceId): boolean =>
  occurrencesOf(frame).some(
    ({ journey }) => journey.id === occurrence && !isOccupied(journey),
  );

/** `frame` after a member was established where the Journey occurrence `arriving` had only arrived. */
export function establish(
  frame: Frame,
  arriving: OccurrenceId,
  place: Place,
): Frame {
  const found = occurrencesOf(frame).find(
    ({ journey }) => journey.id === arriving,
  )?.journey;
  if (!found || isOccupied(found))
    throw new Error(`${arriving} is not arriving at a collection`);
  const fresh = allocator(frame.next);
  const occupied = { ...found, at: occupy(place, fresh) };
  return {
    root: exchange(frame.root, found, occupied),
    next: fresh.next(),
  };
}

/** `frame` after an invoked Journey reached its exit: the stay that invoked it is current again, as the same occurrence. */
export function complete(frame: Frame, { source }: Offer): Frame {
  const { journey, within } = positionAt(frame, source);
  const host = within.at(-1);
  if (host?.at.invoked !== journey)
    throw new Error(
      `Unsupported: ${journey.journey} reaches an exit without having been invoked`,
    );
  const { id, vertex, member, children } = host.at;
  const at = { id, vertex, ...(member && { member }), children };
  return { ...frame, root: exchange(frame.root, host, { ...host, at }) };
}

/**
 * The occurrence an OutgoingTransition establishes afresh: the nearest one of the entered Journey that contains the
 * source. Leaving an invoked Journey cancels its invocation, so nothing inside the outermost invoking stay qualifies.
 */
function reentered({ journey, within }: Position, entered: Id) {
  const chain = [...within, journey];
  const invoking = chain.findIndex(({ at }) => at.invoked !== undefined);
  return chain
    .slice(0, invoking === -1 ? undefined : invoking + 1)
    .findLast((occurrence) => occurrence.journey === entered);
}

/** The stays up to `chain`'s last one that share its presentation. What was invoked is presented by itself. */
const presentedWith = (chain: readonly Occupied[]): readonly Stay[] =>
  chain
    .slice(
      Math.max(
        0,
        chain.findLastIndex(
          (journey, index) => chain[index - 1]?.at.invoked?.id === journey.id,
        ),
      ),
    )
    .map(({ at }) => at);

/** `stay` with the stays around it in which it is presented, outermost first. */
export function surroundingsOf(
  frame: Frame,
  stay: OccurrenceId,
): readonly Stay[] {
  const { journey, within } = positionAt(frame, stay);
  return presentedWith([...within, journey]);
}

/** The Journey occurrence that is, or arrives, at a member of `collection` or its empty State, and what is around it. */
export function holderOf(
  model: Model,
  frame: Frame,
  collection: Id,
): Readonly<{ journey: JourneyOccurrence; around: readonly Stay[] }> {
  const { emptyState } = nodeOf(model, collection, "StateCollection");
  const [found, ...more] = occurrencesOf(frame).filter(({ journey: { at } }) =>
    "vertex" in at
      ? at.member?.collection === collection || at.vertex === emptyState
      : at.collection === collection,
  );
  if (!found || more.length)
    throw new Error(
      `${collection} is current ${more.length + (found ? 1 : 0)} times`,
    );
  return { journey: found.journey, around: presentedWith(found.within) };
}

/** The stays in which what `offer` enters is presented, outermost first. */
export function containersOf(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
): readonly Stay[] {
  const position = positionAt(frame, source);
  if (relationship.type === "InvokingTransition") return [];
  if (relationship.type !== "OutgoingTransition")
    return presentedWith(position.within);
  const entered = journeyOfEntry(model, relationship.toEntry!).id;
  const occurrence = reentered(position, entered);
  return occurrence
    ? presentedWith(positionAt(frame, occurrence.at.id).within)
    : [];
}

const isCurrent = (at: Stay | Arrival, place: Place | Arrival): boolean =>
  "vertex" in at &&
  "vertex" in place &&
  at.vertex === place.vertex &&
  (at.member && place.member
    ? areAlike(at.member, place.member)
    : at.member === place.member);

/** `frame` after `offer` was taken and `place` was established at its destination. */
export function enter(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
  place: Place | Arrival,
): Frame {
  const position = positionAt(frame, source);
  const { journey, within } = position;
  const fresh = allocator(frame.next);
  const exchanged = (
    replaced: JourneyOccurrence,
    replacement: JourneyOccurrence,
  ): Frame => ({
    root: exchange(frame.root, replaced, replacement),
    next: fresh.next(),
  });

  switch (relationship.type) {
    case "Transition":
    case "ApplicationTransition":
    case "AdjacentTransition":
      return exchanged(journey, { ...journey, at: occupy(place, fresh) });
    case "CompositionTransition": {
      const entered = journeyOfEntry(model, relationship.toEntry).id;
      const sibling = within
        .at(-1)
        ?.at.children.find((child) => child.journey === entered);
      if (!sibling)
        throw new Error(`${entered} is not co-present with ${journey.journey}`);
      if (isCurrent(sibling.at, place)) return frame;
      return exchanged(sibling, { ...sibling, at: occupy(place, fresh) });
    }
    case "InvokingTransition": {
      const invoked = begin(
        journeyOfEntry(model, relationship.toEntry!).id,
        place,
        fresh,
      );
      return exchanged(journey, { ...journey, at: { ...journey.at, invoked } });
    }
    case "OutgoingTransition": {
      const entered = journeyOfEntry(model, relationship.toEntry!).id;
      const replacement = begin(entered, place, fresh);
      return exchanged(reentered(position, entered) ?? frame.root, replacement);
    }
  }
}

export type Difference = Readonly<{
  /** In the later Frame only. */
  entered: readonly Stay[];
  left: readonly Stay[];
  retained: readonly Stay[];
  /** Retained, and suspended in the later Frame only. */
  suspended: readonly Stay[];
  /** Retained, and suspended in the earlier Frame only. */
  resumed: readonly Stay[];
  /** Where the Journeys were whose invocation ended. */
  dismissed: readonly Stay[];
}>;

/** What happened to every stay between two Frames of one path. */
export function difference(before: Frame, after: Frame): Difference {
  const [earlier, later] = [before, after].map(
    (frame) =>
      new Map(positionsOf(frame).map(({ journey: { at } }) => [at.id, at])),
  ) as [Map<OccurrenceId, Stay>, Map<OccurrenceId, Stay>];
  const remaining = new Set(
    occurrencesOf(after).map(({ journey }) => journey.id),
  );
  const retained = [...later.values()].filter(({ id }) => earlier.has(id));
  const suspendedIn = (stays: Map<OccurrenceId, Stay>, { id }: Stay) =>
    stays.get(id)?.invoked !== undefined;
  return {
    entered: [...later.values()].filter(({ id }) => !earlier.has(id)),
    left: [...earlier.values()].filter(({ id }) => !later.has(id)),
    retained,
    suspended: retained.filter(
      (stay) => suspendedIn(later, stay) && !suspendedIn(earlier, stay),
    ),
    resumed: retained.filter(
      (stay) => suspendedIn(earlier, stay) && !suspendedIn(later, stay),
    ),
    dismissed: [...earlier.values()].flatMap(({ invoked }) =>
      invoked && isOccupied(invoked) && !remaining.has(invoked.id)
        ? [invoked.at]
        : [],
    ),
  };
}
