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

/** An accessible object as a binding recognized it. */
export type RecognizedObject = Readonly<{
  binding: Id;
  role: string;
  name: string;
}>;

/** A concrete member of a StateCollection: the objects by which its State's bindings recognized it. */
export type Member = Readonly<{
  collection: Id;
  objects: readonly RecognizedObject[];
}>;

export type Stay = Readonly<{
  id: OccurrenceId;
  /** A State or CompositeState; a StateCollection while its entry has established neither a member nor the empty State. */
  vertex: Id;
  member?: Member;
  children: readonly JourneyOccurrence[];
  /** The Journey this stay invoked. The stay is suspended while it is here. */
  invoked?: JourneyOccurrence;
}>;

export type JourneyOccurrence = Readonly<{
  id: OccurrenceId;
  journey: Id;
  at: Stay;
}>;

export type Frame = Readonly<{ root: JourneyOccurrence; next: number }>;

/** What was established at a destination, before it has occurrences. */
export type Place = Readonly<{
  vertex: Id;
  member?: Member;
  children: readonly Readonly<{ journey: Id; at: Place }>[];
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

/** A relationship the Graph permits from a current stay. */
export type Offer = Readonly<{
  relationship: Relationship;
  source: OccurrenceId;
}>;

/** What a relationship enters, or the exit it reaches. */
export type Destination =
  | Readonly<{ exit: Id }>
  | Readonly<{
      vertex: Id;
      toEntry?: Id;
      /** The member an action on the current member stays at. */
      same?: Member;
      /** The member a member transition leaves. */
      other?: Member;
    }>;

/** A Journey occurrence with the ones it lies within, outermost first. */
export type Position = Readonly<{
  journey: JourneyOccurrence;
  within: readonly JourneyOccurrence[];
}>;

const inside = ({ children, invoked }: Stay): readonly JourneyOccurrence[] =>
  invoked ? [...children, invoked] : children;

function positionsFrom(
  journey: JourneyOccurrence,
  within: readonly JourneyOccurrence[],
): readonly Position[] {
  return [
    { journey, within },
    ...inside(journey.at).flatMap((child) =>
      positionsFrom(child, [...within, journey]),
    ),
  ];
}

/** Every Journey occurrence of the Frame, containing ones first. */
export const positionsOf = (frame: Frame): readonly Position[] =>
  positionsFrom(frame.root, []);

export function positionAt(frame: Frame, stay: OccurrenceId): Position {
  const found = positionsOf(frame).find(
    ({ journey }) => journey.at.id === stay,
  );
  if (!found) throw new Error(`${stay} is not in the Frame`);
  return found;
}

/** A stay that invoked a Journey, or contains one that did, takes no relationship until the invocation ends. */
export const isRetaining = ({ children, invoked }: Stay): boolean =>
  invoked !== undefined || children.some((child) => isRetaining(child.at));

export const sameMember = (one?: Member, other?: Member): boolean =>
  one?.collection === other?.collection &&
  one?.objects.length === other?.objects.length &&
  (one?.objects ?? []).every((object) =>
    other?.objects.some(
      ({ binding, role, name }) =>
        binding === object.binding &&
        role === object.role &&
        name === object.name,
    ),
  );

export const collectionOf = (model: Model, vertex: Id) =>
  nodesOf(model, "StateCollection").find(({ memberState }) =>
    memberState.includes(vertex),
  );

const isMemberTransition = (model: Model, { id }: Relationship) =>
  nodesOf(model, "StateCollection").some(({ memberTransitions }) =>
    memberTransitions?.includes(id),
  );

/** The relationships the Graph declares out of where `journey` is. */
function declaredAt(model: Model, { journey, at }: JourneyOccurrence) {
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
      declaredAt(model, journey).map((relationship) => ({
        relationship,
        source: journey.at.id,
      })),
    );

function unsupportedAdjacency({ id }: Relationship): never {
  throw new Error(`Unsupported: ${id} is an AdjacentTransition`);
}

/** What `offer` enters. Fails for what this package does not support. */
export function destinationOf(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
): Destination {
  if (relationship.type === "AdjacentTransition")
    return unsupportedAdjacency(relationship);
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
    ...(member && to === vertex ? { same: member } : {}),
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

const occupy = ({ children, ...place }: Place, fresh: Allocator): Stay => ({
  id: fresh.id(),
  ...place,
  children: children.map(({ journey, at }) => begin(journey, at, fresh)),
});

const begin = (
  journey: Id,
  at: Place,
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

export function openFrame(journey: Id, at: Place): Frame {
  const fresh = allocator(1);
  return { root: begin(journey, at, fresh), next: fresh.next() };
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

/** The occurrences that contain what `offer` enters, outermost first. */
export function containersOf(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
): readonly JourneyOccurrence[] {
  const position = positionAt(frame, source);
  const { journey, within } = position;
  if (relationship.type === "InvokingTransition") return [...within, journey];
  if (relationship.type !== "OutgoingTransition") return within;
  const entered = journeyOfEntry(model, relationship.toEntry!).id;
  const occurrence = reentered(position, entered);
  return occurrence ? positionAt(frame, occurrence.at.id).within : [];
}

/** `frame` after `offer` was taken and `place` was established at its destination. */
export function enter(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
  place: Place,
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
      return exchanged(journey, { ...journey, at: occupy(place, fresh) });
    case "CompositionTransition": {
      const entered = journeyOfEntry(model, relationship.toEntry).id;
      const sibling = within
        .at(-1)
        ?.at.children.find((child) => child.journey === entered);
      if (!sibling)
        throw new Error(`${entered} is not co-present with ${journey.journey}`);
      const current =
        sibling.at.vertex === place.vertex &&
        sameMember(sibling.at.member, place.member);
      if (current) return frame;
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
    case "AdjacentTransition":
      return unsupportedAdjacency(relationship);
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
}>;

/** What happened to every stay between two Frames of one path. */
export function difference(before: Frame, after: Frame): Difference {
  const [earlier, later] = [before, after].map(
    (frame) =>
      new Map(positionsOf(frame).map(({ journey: { at } }) => [at.id, at])),
  ) as [Map<OccurrenceId, Stay>, Map<OccurrenceId, Stay>];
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
  };
}
