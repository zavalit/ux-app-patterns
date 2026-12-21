// The current semantic situation: an immutable tree of occurrences. A Journey occurrence is at one stay, a stay at a
// CompositeState holds its child Journeys, and a stay that invoked a Journey holds that one too. Leaving a stay
// therefore leaves everything inside it. Nothing here reads a page.
import type { Ref } from "./executor.ts";
import {
  collectionOf,
  isOf,
  journeyOfEntry,
  nodeOf,
  nodesOf,
  type Id,
  type Model,
  type Node,
  type NodeType,
} from "./model.ts";

/** Names one Journey occurrence or one stay. Never used again within a path. */
export type OccurrenceId = string;

/** A concrete member of a StateCollection: the rendered objects that represent it, which only the executor can read. */
export type Member = Readonly<{
  collection: Id;
  state: Id;
  objects: readonly Readonly<{ binding: Id; ref: Ref }>[];
  /** The instance key, where a SurfaceInstanceResolver is declared. */
  key?: string;
}>;

export type Stay = Readonly<{
  id: OccurrenceId;
  /** A State or CompositeState, never a StateCollection. */
  vertex: Id;
  member?: Member;
  children: readonly JourneyOccurrence[];
  /** Present while the stay is suspended. */
  invoked?: JourneyOccurrence;
}>;

/** An entry of a StateCollection for which no member is selected yet. It is not an active State. */
export type Unresolved = Readonly<{ entry: Id; collection: Id }>;

export type JourneyOccurrence = Readonly<{
  id: OccurrenceId;
  journey: Id;
  at: Stay | Unresolved;
}>;

export type Frame = Readonly<{ root: JourneyOccurrence; next: number }>;

/** What was recognized at a destination, before it is given occurrences. */
export type Place = Readonly<{
  vertex: Id;
  member?: Member;
  children: readonly Readonly<{ journey: Id; at: Place | Unresolved }>[];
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

/** One relationship that the Graph permits at one current stay. */
export type Offer = Readonly<{
  relationship: Relationship;
  source: OccurrenceId;
  /** Which of its two movements, for an AdjacentTransition. */
  direction?: Direction;
}>;

export const isStay = (at: Stay | Place | Unresolved): at is Stay | Place =>
  "vertex" in at;

/** Whether two members are the same one. A declared instance key decides; otherwise only the same objects do. */
export const isSameMember = (one?: Member, other?: Member): boolean =>
  one?.collection === other?.collection &&
  (one?.key !== undefined || other?.key !== undefined
    ? one?.key === other?.key
    : one?.objects.length === other?.objects.length &&
      (one?.objects ?? []).every(({ ref }) =>
        other?.objects.some((object) => object.ref === ref),
      ));

/** A Journey occurrence at a stay, and the ones around it, outermost first. */
type Located = Readonly<{
  journey: JourneyOccurrence;
  stay: Stay;
  around: readonly Located[];
}>;

const inside = ({ children, invoked }: Stay): readonly JourneyOccurrence[] =>
  invoked ? [...children, invoked] : children;

function locatedIn(
  journey: JourneyOccurrence,
  around: readonly Located[] = [],
): readonly Located[] {
  const stay = journey.at;
  if (!("id" in stay)) return [];
  const here = { journey, stay, around };
  return [
    here,
    ...inside(stay).flatMap((child) => locatedIn(child, [...around, here])),
  ];
}

export const staysOf = ({ root }: Frame): readonly Stay[] =>
  locatedIn(root).map(({ stay }) => stay);

function locate({ root }: Frame, id: OccurrenceId): Located {
  const found = locatedIn(root).find(({ stay }) => stay.id === id);
  if (!found) throw new Error(`${id} is not in the Frame`);
  return found;
}

export const stayOf = (frame: Frame, id: OccurrenceId): Stay =>
  locate(frame, id).stay;

/** The stays that `id` is presented in, outermost first, ending with itself. An invoked Journey is presented alone. */
export function presentationOf(
  frame: Frame,
  id: OccurrenceId,
): readonly Stay[] {
  const located = locate(frame, id);
  const chain = [...located.around, located];
  const invoker = chain.findLastIndex(
    ({ stay }, index) =>
      stay.invoked !== undefined && stay.invoked === chain[index + 1]?.journey,
  );
  return chain.slice(invoker + 1).map(({ stay }) => stay);
}

/** Every Journey occurrence with the stay it is presented in, which a root and an invoked Journey do not have. */
export const journeysOf = ({
  root,
}: Frame): readonly Readonly<{
  journey: JourneyOccurrence;
  host?: OccurrenceId;
}>[] => [
  { journey: root },
  ...locatedIn(root).flatMap(({ stay }) => [
    ...stay.children.map((journey) => ({ journey, host: stay.id })),
    ...(stay.invoked ? [{ journey: stay.invoked }] : []),
  ]),
];

export type UnresolvedEntry = Unresolved &
  Readonly<{ id: OccurrenceId; host?: OccurrenceId }>;

/** Every entry that still waits for a member. */
export const unresolvedOf = (frame: Frame): readonly UnresolvedEntry[] =>
  journeysOf(frame).flatMap(({ journey: { id, at }, ...presented }) =>
    "id" in at ? [] : [{ ...at, id, ...presented }],
  );

/** Whether an invocation is active at `at` or inside it, which then takes no relationship. */
export const isRetained = (at: Stay | Unresolved): boolean =>
  "id" in at &&
  (at.invoked !== undefined ||
    at.children.some((child) => isRetained(child.at)));

export const isMemberTransition = (model: Model, { id }: Relationship) =>
  nodesOf(model, "StateCollection").some(({ memberTransitions }) =>
    memberTransitions?.includes(id),
  );

function declaredAt(
  model: Model,
  { journey, stay }: Located,
): readonly Relationship[] {
  const collection = collectionOf(model, stay.vertex);
  const vertex = nodeOf(model, stay.vertex, "State", "CompositeState");
  const local = [
    ...(nodeOf(model, journey.journey, "Journey").transitions ?? []),
    ...(collection?.memberTransitions ?? []),
  ]
    .map((id) => nodeOf(model, id, ...relationshipTypes))
    .filter(
      (edge) =>
        "from" in edge &&
        (edge.from === stay.vertex || edge.from === collection?.id) &&
        !("fromExit" in edge),
    );
  const entering = isOf(vertex, "State") ? vertex.toEntryTransitions : [];
  return [
    ...local,
    ...(entering ?? []).map((id) => nodeOf(model, id, ...relationshipTypes)),
  ];
}

/** Every relationship the Graph permits now. Their conditions are not evaluated here. */
export const permittedIn = (model: Model, frame: Frame): readonly Offer[] =>
  locatedIn(frame.root)
    .filter(({ stay }) => !isRetained(stay))
    .flatMap((located) =>
      declaredAt(model, located).flatMap((relationship): Offer[] => {
        const offer = { relationship, source: located.stay.id };
        return relationship.type === "AdjacentTransition"
          ? [
              { ...offer, direction: "forward" },
              { ...offer, direction: "backward" },
            ]
          : [offer];
      }),
    );

/** Allocates occurrences that no earlier Frame of the path had. */
class Fresh {
  next: number;
  constructor(frame: Pick<Frame, "next">) {
    this.next = frame.next;
  }
  id = (): OccurrenceId => `o${this.next++}`;
  begin = (journey: Id, at: Place | Unresolved): JourneyOccurrence => ({
    id: this.id(),
    journey,
    at: this.occupy(at),
  });
  occupy = (at: Place | Unresolved): Stay | Unresolved =>
    isStay(at)
      ? {
          ...at,
          id: this.id(),
          children: at.children.map((child) =>
            this.begin(child.journey, child.at),
          ),
        }
      : at;
}

/** `tree` in which `replaced` is `replacement`. Everything that does not contain it stays the same object. */
function exchange(
  tree: JourneyOccurrence,
  replaced: JourneyOccurrence,
  replacement: JourneyOccurrence,
): JourneyOccurrence {
  if (tree === replaced) return replacement;
  const { at } = tree;
  if (!("id" in at)) return tree;
  const within = (child: JourneyOccurrence) =>
    exchange(child, replaced, replacement);
  const children = at.children.map(within);
  const invoked = at.invoked && within(at.invoked);
  const isKept =
    invoked === at.invoked &&
    children.every((child, index) => child === at.children[index]);
  return isKept
    ? tree
    : { ...tree, at: { ...at, children, ...(invoked && { invoked }) } };
}

export function openFrame(journey: Id, at: Place | Unresolved): Frame {
  const fresh = new Fresh({ next: 1 });
  const root = fresh.begin(journey, at);
  return { root, next: fresh.next };
}

/** `frame` in which the unresolved entry `id` is at `place`. */
export function resolveEntry(
  frame: Frame,
  id: OccurrenceId,
  place: Place | Unresolved,
): Frame {
  const waiting = journeysOf(frame).find(({ journey }) => journey.id === id);
  if (!waiting || "id" in waiting.journey.at)
    throw new Error(`${id} is not an unresolved entry`);
  const { journey } = waiting;
  const fresh = new Fresh(frame);
  const resolved = { ...journey, at: fresh.occupy(place) };
  return { root: exchange(frame.root, journey, resolved), next: fresh.next };
}

/** The stay that resumes when the invoked Journey at `source` reaches its exit. */
export function invokerOf(frame: Frame, source: OccurrenceId): Stay {
  const { journey, around } = locate(frame, source);
  const invoker = around.at(-1)?.stay;
  if (invoker?.invoked !== journey)
    throw new Error(
      `Unsupported: ${journey.journey} reaches an exit without having been invoked`,
    );
  return invoker;
}

/** `frame` after the invoked Journey at `source` reached its exit. The same occurrence is current again. */
export function complete(frame: Frame, source: OccurrenceId): Frame {
  const { journey, stay } = locate(frame, invokerOf(frame, source).id);
  const at: { -readonly [K in keyof Stay]: Stay[K] } = { ...stay };
  delete at.invoked;
  return { ...frame, root: exchange(frame.root, journey, { ...journey, at }) };
}

/**
 * The occurrence that an OutgoingTransition into `entered` establishes afresh: the nearest one around the source. To
 * leave an invoked Journey is to leave what invoked it, so nothing within the outermost invoking stay remains.
 */
function reentered(frame: Frame, source: OccurrenceId, entered: Id) {
  const located = locate(frame, source);
  const chain = [...located.around, located];
  const invoking = chain.findIndex(({ stay }) => stay.invoked !== undefined);
  return chain
    .slice(0, invoking === -1 ? undefined : invoking + 1)
    .findLast(({ journey }) => journey.journey === entered);
}

/** The stay in which what `offer` enters is presented; none for an invoked Journey or a new root. */
export function hostOf(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
): Stay | undefined {
  if (relationship.type === "InvokingTransition") return undefined;
  if (relationship.type !== "OutgoingTransition")
    return locate(frame, source).around.at(-1)?.stay;
  const entered = journeyOfEntry(model, entryOf(relationship));
  return reentered(frame, source, entered)?.around.at(-1)?.stay;
}

/** The Journey occurrence beside the source that a CompositionTransition moves. */
export function siblingOf(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
): JourneyOccurrence {
  const entered = journeyOfEntry(model, entryOf(relationship));
  const sibling = locate(frame, source)
    .around.at(-1)
    ?.stay.children.find(({ journey }) => journey === entered);
  if (!sibling) throw new Error(`${entered} is not co-present with ${source}`);
  return sibling;
}

/** Where the invoked Journeys around `source` are that `successor` no longer has. */
export function closedBy(
  frame: Frame,
  source: OccurrenceId,
  successor: Frame,
): readonly Stay[] {
  const kept = journeysOf(successor).map(({ journey }) => journey.id);
  const located = locate(frame, source);
  return [...located.around, located]
    .filter(
      ({ journey }, index, chain) =>
        chain[index - 1]?.stay.invoked === journey &&
        !kept.includes(journey.id),
    )
    .map(({ stay }) => stay);
}

/** The fixed entry that an entry transition names. */
export function entryOf(relationship: Relationship): Id {
  if (!("toEntry" in relationship) || relationship.toEntry === undefined)
    throw new Error(`Unsupported: ${relationship.id} selects its entry`);
  return relationship.toEntry;
}

/** `frame` after `offer` was taken into `place`. The same Frame when the destination was already current. */
export function enter(
  model: Model,
  frame: Frame,
  offer: Offer,
  place: Place | Unresolved,
): Frame {
  const { relationship, source } = offer;
  const { journey, stay } = locate(frame, source);
  const fresh = new Fresh(frame);
  const replace = (
    replaced: JourneyOccurrence,
    replacement: JourneyOccurrence,
  ): Frame => ({
    root: exchange(frame.root, replaced, replacement),
    next: fresh.next,
  });

  switch (relationship.type) {
    case "Transition":
    case "ApplicationTransition":
    case "AdjacentTransition":
      return replace(journey, { ...journey, at: fresh.occupy(place) });
    case "CompositionTransition": {
      const sibling = siblingOf(model, frame, offer);
      const { at } = sibling;
      const isCurrent =
        "id" in at &&
        isStay(place) &&
        at.vertex === place.vertex &&
        isSameMember(at.member, place.member);
      return isCurrent
        ? frame
        : replace(sibling, { ...sibling, at: fresh.occupy(place) });
    }
    case "InvokingTransition": {
      const entered = journeyOfEntry(model, entryOf(relationship));
      const invoked = fresh.begin(entered, place);
      return replace(journey, { ...journey, at: { ...stay, invoked } });
    }
    case "OutgoingTransition": {
      const entered = journeyOfEntry(model, entryOf(relationship));
      const replaced = reentered(frame, source, entered)?.journey ?? frame.root;
      return replace(replaced, fresh.begin(entered, place));
    }
  }
}
