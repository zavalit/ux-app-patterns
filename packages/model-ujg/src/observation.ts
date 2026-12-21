// Reads the model's own recognition definitions against one situation of a page: which vertex is there, which concrete
// members, and which objects offer a relationship. It holds nothing between two readings.
import {
  collectionOf,
  containersOf,
  holderOf,
  memberAmong,
  areAlike,
  isAlike,
  positionAt,
  surroundingsOf,
  type Arrival,
  type Destination,
  type Frame,
  type Member,
  type OccurrenceId,
  type Offer,
  type Place,
  type RecognizedObject,
  type Stay,
} from "./frame.ts";
import {
  contextsOf,
  queriesOf,
  queryOf,
  Unsettled,
  type Scope,
  type Target,
  type View,
} from "./locator.ts";
import {
  isOf,
  nodeOf,
  nodesOf,
  vertexOf,
  type Id,
  type Model,
  type Node,
} from "./model.ts";

/** One look at a page through a model. */
export type Reading = Readonly<{ model: Model; view: View }>;

export type RecognizedMember = Readonly<{ state: Id; member: Member }>;

/** A member with its targets, in the order of its objects. */
type Present = RecognizedMember & Readonly<{ targets: readonly Target[] }>;

/** A member that can be established where a Journey occurrence arrived, and the conditions observed at it. */
export type Candidate = RecognizedMember &
  Readonly<{ occurrence: OccurrenceId; conditions: readonly Id[] }>;

const unbound: Scope = new Map();

/** `scope`, in which the locators that recognize `member` stand for its targets. */
const inMember = (
  model: Model,
  scope: Scope,
  { member, targets }: Present,
): Scope =>
  new Map([
    ...scope,
    ...member.objects.flatMap(({ binding }, index) =>
      nodeOf(model, binding, "ObservationBinding").locators.map(
        (locator) => [locator, targets[index]!] as const,
      ),
    ),
  ]);

/** The bindings that recognize a State, CompositeState or Command. Each is a way of its own to recognize it. */
function bindingsOf(model: Model, graphNode: Id) {
  const surfaces = nodesOf(model, "Surface")
    .filter((surface) => surface.graphNode === graphNode)
    .map(({ id }) => id);
  const bindings = nodesOf(model, "ObservationBinding").filter((binding) =>
    surfaces.includes(binding.observeSurface),
  );
  if (!bindings.length)
    throw new Error(`The model declares no way to recognize ${graphNode}`);
  return bindings;
}

const isExpected = (
  { expectedMatchCount }: Node<"ObservationBinding">,
  count: number,
) =>
  expectedMatchCount === undefined ? count > 0 : count === expectedMatchCount;

async function isRecognized(
  { model, view }: Reading,
  vertex: Id,
  scope: Scope,
): Promise<boolean> {
  for (const binding of bindingsOf(model, vertex)) {
    const found = await view.find(queriesOf(model, binding), scope);
    if (isExpected(binding, found.length)) return true;
  }
  return false;
}

/** What is observed of `target`, which `binding` found. */
async function observed(
  { model, view }: Reading,
  binding: Node<"ObservationBinding">,
  target: Target,
): Promise<RecognizedObject> {
  const object = { binding: binding.id, ...(await view.describe(target)) };
  if (binding.surfaceInstanceResolver === undefined) return object;
  const { instanceKeyFeature } = nodeOf(
    model,
    binding.surfaceInstanceResolver,
    "SurfaceInstanceResolver",
  );
  const { accessibleFeatureName } = nodeOf(
    model,
    instanceKeyFeature,
    "AccessibleFeature",
  );
  const key = await view.featureOf(target, accessibleFeatureName);
  if (!key)
    throw new Unsettled(`${binding.id} found an object without instance key`);
  return { ...object, key };
}

type Match = Readonly<{
  state: Id;
  binding: Node<"ObservationBinding">;
  target: Target;
}>;

/** Every object that recognizes a member of `collection`, in presentation order. */
async function matchesOf(
  { model, view }: Reading,
  collection: Id,
  scope: Scope,
): Promise<readonly Match[]> {
  const matches = new Map<Target, Match>();
  for (const state of nodeOf(model, collection, "StateCollection").memberState)
    for (const binding of bindingsOf(model, state)) {
      const targets = await view.find(queriesOf(model, binding), scope);
      if (isExpected(binding, targets.length))
        for (const target of targets)
          matches.set(target, { state, binding, target });
    }
  const arranged = await view.arrange([...matches.keys()]);
  return arranged.flatMap(({ target, inside, equal }) => {
    const match = matches.get(target)!;
    const { state, binding } = match;
    const same = equal.map((item) => matches.get(item)!);
    if (same.some((other) => other.state !== state))
      throw new Error(`An object is recognized as two States of ${collection}`);
    // What another binding of the State finds inside a member, such as the button of a row, is a part of that member.
    const isPart = inside
      .map((item) => matches.get(item)!)
      .some((other) => other.state === state && other.binding !== binding);
    return isPart ? [] : [match];
  });
}

/** The objects of each member. Bindings that find one object each find the same member in several ways. */
function membersIn(matches: readonly Match[]): readonly (readonly Match[])[] {
  const members: Match[][] = [];
  for (const match of matches) {
    const alike = matches.filter(({ state }) => state === match.state);
    const bindings = new Set(alike.map(({ binding }) => binding));
    if (bindings.size > 1 && bindings.size < alike.length)
      throw new Error(
        `Unsupported: several members at ${match.state} are recognized in several ways, which the model does not relate`,
      );
    const member =
      bindings.size > 1 && members.find(([one]) => one?.state === match.state);
    if (member) member.push(match);
    else members.push([match]);
  }
  return members;
}

/** The members of `collection` in the order in which they are presented. */
async function membersOf(
  reading: Reading,
  collection: Id,
  scope: Scope,
): Promise<readonly Present[]> {
  const members = membersIn(await matchesOf(reading, collection, scope));
  const present: Present[] = [];
  for (const [index, matches] of members.entries()) {
    const objects: RecognizedObject[] = [];
    for (const { binding, target } of matches)
      objects.push(await observed(reading, binding, target));
    present.push({
      state: matches[0]!.state,
      member: { collection, objects, position: { index, of: members.length } },
      targets: matches.map(({ target }) => target),
    });
  }
  return present;
}

/** The scope inside the last of `stays`, each recognized within the ones before; nothing when one is not there. */
async function scopeWithin(
  reading: Reading,
  stays: readonly Stay[],
): Promise<Scope | undefined> {
  let scope = unbound;
  for (const { vertex, member } of stays) {
    if (member) {
      const members = await membersOf(reading, member.collection, scope);
      const found = memberAmong(members, member);
      if (found?.state !== vertex) return undefined;
      scope = inMember(reading.model, scope, found);
    } else if (!(await isRecognized(reading, vertex, scope))) return undefined;
  }
  return scope;
}

/** The scope of `stay`, which has to be on the page. */
async function scopeAt(
  reading: Reading,
  frame: Frame,
  stay: OccurrenceId,
): Promise<Scope> {
  const scope = await scopeWithin(reading, surroundingsOf(frame, stay));
  if (!scope) throw new Unsettled(`${stay} is not recognized`);
  return scope;
}

/** Whether a stay is on the page, with the stays it is presented in. */
export const isPresent = async (
  reading: Reading,
  frame: Frame,
  stay: OccurrenceId,
): Promise<boolean> =>
  (await scopeWithin(reading, surroundingsOf(frame, stay))) !== undefined;

/** Whether the page shows what recognizes `stay`, whatever is around it. */
export async function isShown(
  reading: Reading,
  { vertex, member }: Stay,
): Promise<boolean> {
  return member
    ? (await membersOf(reading, member.collection, unbound)).length > 0
    : isRecognized(reading, vertex, unbound);
}

/** Whether a Condition holds at the member of its collection that `stays` lie in; nothing when that is not modeled. */
async function holdsAt(
  { model, view }: Reading,
  id: Id,
  members: readonly Member[],
  scope: Scope,
): Promise<boolean | undefined> {
  const condition = nodeOf(model, id, "Condition", "ObservableCondition");
  if (condition.type === "Condition") return undefined;
  const member = members.find(
    ({ collection }) => collection === condition.collection,
  );
  if (!member) return undefined;
  const targets = member.objects
    .flatMap(
      ({ binding }) => nodeOf(model, binding, "ObservationBinding").locators,
    )
    .map((locator) => scope.get(locator)!);
  for (const query of queriesOf(model, condition))
    if (!(await view.find([query], scope, targets)).length) return false;
  return true;
}

/** Whether a Condition holds at `stay`; nothing when the model gives no way to observe that there. */
export async function observeCondition(
  reading: Reading,
  frame: Frame,
  stay: OccurrenceId,
  id: Id,
): Promise<boolean | undefined> {
  const members = surroundingsOf(frame, stay).flatMap(
    ({ member }) => member ?? [],
  );
  return holdsAt(reading, id, members, await scopeAt(reading, frame, stay));
}

/** The current occurrence of `collection`: which Journey is there, the scope around it, and the members it shows. */
async function presentedIn(reading: Reading, frame: Frame, collection: Id) {
  const { journey, around } = holderOf(reading.model, frame, collection);
  const scope = await scopeWithin(reading, around);
  if (!scope) throw new Unsettled(`${collection} is not recognized`);
  const members = await membersOf(reading, collection, scope);
  return { journey, scope, members };
}

/** Whether every one of `conditions` is observed to hold at `found`. What cannot be observed does not count as held. */
async function qualifies(
  reading: Reading,
  scope: Scope,
  found: Present,
  conditions: readonly Id[],
): Promise<boolean> {
  const inside = inMember(reading.model, scope, found);
  for (const condition of conditions)
    if (!(await holdsAt(reading, condition, [found.member], inside)))
      return false;
  return true;
}

/** The members `collection` shows in its current occurrence at which every one of `conditions` is observed to hold. */
export async function recognizeMembers(
  reading: Reading,
  frame: Frame,
  collection: Id,
  conditions: readonly Id[],
): Promise<readonly Candidate[]> {
  const { journey, scope, members } = await presentedIn(
    reading,
    frame,
    collection,
  );
  const candidates: Candidate[] = [];
  for (const found of members)
    if (await qualifies(reading, scope, found, conditions)) {
      const { state, member } = found;
      candidates.push({ occurrence: journey.id, state, member, conditions });
    }
  return candidates;
}

/** The member presented directly after or before the one at the source of `offer`, an AdjacentTransition. */
export async function recognizeNeighbor(
  reading: Reading,
  frame: Frame,
  { relationship, source, direction }: Offer,
): Promise<RecognizedMember | undefined> {
  const { member } = positionAt(frame, source).journey.at;
  if (!member)
    throw new Error(`Unsupported: ${relationship.id} is not between members`);
  const { members } = await presentedIn(reading, frame, member.collection);
  const current = memberAmong(members, member);
  if (!current) throw new Unsettled(`${source} is not recognized`);
  const step = direction === "forward" ? 1 : -1;
  const neighbor = members[members.indexOf(current) + step];
  return neighbor && { state: neighbor.state, member: neighbor.member };
}

/** Where something is established: the entry that was selected, if any, and what is around it. */
type Surroundings = Readonly<{ toEntry?: Id; scope: Scope }>;

/** What is on the page inside `vertex`, once `vertex` itself was recognized there. */
async function establishInside(
  reading: Reading,
  vertex: Id,
  surroundings: Surroundings,
): Promise<Place | undefined> {
  const node = nodeOf(reading.model, vertex, "State", "CompositeState");
  const children: { journey: Id; at: Place | Arrival }[] = [];
  for (const journey of "subjourneys" in node ? node.subjourneys : []) {
    const at = await establishJourney(reading, journey, surroundings);
    if (!at) return undefined;
    children.push({ journey, at });
  }
  return { vertex, children };
}

async function establishMember(
  reading: Reading,
  found: Present,
  { scope, ...entering }: Surroundings,
): Promise<Place | undefined> {
  const inside = await establishInside(reading, found.state, {
    ...entering,
    scope: inMember(reading.model, scope, found),
  });
  return inside && { ...inside, member: found.member };
}

/** What `entry` establishes. Where a collection shows several members, it only arrives: a resolver selects the member. */
async function establishEntry(
  reading: Reading,
  entry: Id,
  surroundings: Surroundings,
): Promise<Place | Arrival | undefined> {
  const { state } = nodeOf(reading.model, entry, "JourneyEntry");
  const node = vertexOf(reading.model, state);
  if (!isOf(node, ["StateCollection"]))
    return establishVertex(reading, state, surroundings);
  const [only, ...more] = await membersOf(reading, state, surroundings.scope);
  if (more.length) return { entry, collection: state };
  if (only) return establishMember(reading, only, surroundings);
  return node.emptyState === undefined
    ? undefined
    : establishVertex(reading, node.emptyState, surroundings);
}

async function establishVertex(
  reading: Reading,
  vertex: Id,
  surroundings: Surroundings,
): Promise<Place | undefined> {
  if (collectionOf(reading.model, vertex))
    throw new Error(`Unsupported: a movement names the member State ${vertex}`);
  return (await isRecognized(reading, vertex, surroundings.scope))
    ? establishInside(reading, vertex, surroundings)
    : undefined;
}

function establishJourney(
  reading: Reading,
  journey: Id,
  surroundings: Surroundings,
): Promise<Place | Arrival | undefined> {
  const { entries, defaultEntry } = nodeOf(reading.model, journey, "Journey");
  const entry =
    entries.find((id) => id === surroundings.toEntry) ?? defaultEntry;
  if (entry === undefined)
    throw new Error(`Unsupported: ${journey} leaves its entry open`);
  return establishEntry(reading, entry, surroundings);
}

/** What the default entry of `journey` establishes on a page that was just opened. */
export const recognizeJourney = (reading: Reading, journey: Id) =>
  establishJourney(reading, journey, { scope: unbound });

/** What `candidate` establishes where its Journey occurrence arrived, or nothing while it does not qualify. */
export async function recognizeCandidate(
  reading: Reading,
  frame: Frame,
  { state, member, conditions }: Candidate,
): Promise<Place | undefined> {
  const { scope, members } = await presentedIn(
    reading,
    frame,
    member.collection,
  );
  const found = memberAmong(members, member);
  return found?.state === state &&
    (await qualifies(reading, scope, found, conditions))
    ? establishMember(reading, found, { scope })
    : undefined;
}

/** What `offer`'s destination is on the page, or nothing while it is not recognized. */
export async function recognizeDestination(
  reading: Reading,
  frame: Frame,
  offer: Offer,
  destination: Exclude<Destination, { exit: Id }>,
): Promise<Place | Arrival | undefined> {
  const { model } = reading;
  const { vertex, toEntry, member, other } = destination;
  const scope = await scopeWithin(reading, containersOf(model, frame, offer));
  if (!scope) return undefined;
  const surroundings = { scope, ...(toEntry !== undefined && { toEntry }) };
  if (member) {
    const members = await membersOf(reading, member.collection, scope);
    const found = memberAmong(members, member);
    return found?.state === vertex
      ? establishMember(reading, found, surroundings)
      : undefined;
  }
  if (other) {
    const [only, ...more] = await membersOf(reading, vertex, scope);
    return !only || more.length || areAlike(only.member, other)
      ? undefined
      : establishMember(reading, only, surroundings);
  }
  const { relationship } = offer;
  return "to" in relationship
    ? establishVertex(reading, vertex, surroundings)
    : establishEntry(reading, relationship.toEntry!, surroundings);
}

/** The vertex whose object a command's locator is looked for in, if its context is one. */
function vertexAround(model: Model, locator: Id): Id | undefined {
  for (const context of contextsOf(model, locator)) {
    const vertex =
      nodesOf(model, "ObservationBinding")
        .filter(({ locators }) => locators.includes(context))
        .map((item) => nodeOf(model, item.observeSurface, "Surface").graphNode)
        .find((id) =>
          isOf(model.nodes.get(id)!, ["State", "CompositeState"]),
        ) ?? vertexAround(model, context);
    if (vertex) return vertex;
  }
  return undefined;
}

/**
 * The ways to recognize a command that belong to the last of `stays`. A folder row's link is not a way to act on
 * another State, and a command that a member itself presents is given there.
 */
function commandBindings(model: Model, command: Id, stays: readonly Stay[]) {
  const vertices = stays.map(({ vertex }) => vertex);
  const bindings = bindingsOf(model, command).filter(({ locators }) =>
    locators
      .map((locator) => vertexAround(model, locator))
      .every((vertex) => vertex === undefined || vertices.includes(vertex)),
  );
  const own = (stays.at(-1)?.member?.objects ?? []).flatMap(
    ({ binding }) => nodeOf(model, binding, "ObservationBinding").locators,
  );
  const isOwn = (locator: Id): boolean =>
    own.includes(locator) || contextsOf(model, locator).some(isOwn);
  const presented = bindings.filter(({ locators }) => locators.some(isOwn));
  return presented.length ? presented : bindings;
}

type Affordance = Readonly<{ object: RecognizedObject; target: Target }>;

async function affordancesOf(
  reading: Reading,
  frame: Frame,
  { relationship, source }: Offer,
): Promise<readonly Affordance[]> {
  if (!("command" in relationship) || relationship.command === undefined)
    return [];
  const { model, view } = reading;
  const scope = await scopeAt(reading, frame, source);
  const found: Affordance[] = [];
  for (const binding of commandBindings(
    model,
    relationship.command,
    surroundingsOf(frame, source),
  )) {
    const targets = await view.find(queriesOf(model, binding), scope);
    if (isExpected(binding, targets.length))
      for (const target of targets)
        found.push({
          object: await observed(reading, binding, target),
          target,
        });
  }
  return found;
}

/** The objects through which the command of `offer` can be given. */
export const recognizeAffordances = async (
  reading: Reading,
  frame: Frame,
  offer: Offer,
): Promise<readonly RecognizedObject[]> =>
  (await affordancesOf(reading, frame, offer)).map(({ object }) => object);

/** What the objects that `binding` finds are like. It has to belong to a vertex that is current and not suspended. */
export async function recognizeObjects(
  reading: Reading,
  frame: Frame,
  stay: OccurrenceId,
  id: Id,
): Promise<readonly RecognizedObject[]> {
  const { model, view } = reading;
  const binding = nodeOf(model, id, "ObservationBinding");
  const { graphNode } = nodeOf(model, binding.observeSurface, "Surface");
  if (graphNode !== positionAt(frame, stay).journey.at.vertex)
    throw new Error(`${id} does not recognize what is at ${stay}`);
  const scope = await scopeAt(reading, frame, stay);
  const targets = await view.find(queriesOf(model, binding), scope);
  if (!isExpected(binding, targets.length)) return [];
  const found: RecognizedObject[] = [];
  for (const target of targets)
    found.push(await observed(reading, binding, target));
  return found;
}

/** What one step of an interaction is aimed at. */
export type Aim =
  | Readonly<{ locator: Id }>
  /** An object through which the command can be given: this one, or the only one. */
  | Readonly<{ affordance: RecognizedObject | "only" }>
  | Readonly<{ member: Member }>;

/** The targets that `aim` means at the source of `offer`. Only a single one can be acted on. */
export async function targetsOf(
  reading: Reading,
  frame: Frame,
  offer: Offer,
  aim: Aim,
): Promise<readonly Target[]> {
  const { model, view } = reading;
  const { source } = offer;
  if ("locator" in aim)
    return view.find(
      [queryOf(model, aim.locator)],
      await scopeAt(reading, frame, source),
    );
  if ("member" in aim) {
    const { collection } = aim.member;
    const { members } = await presentedIn(reading, frame, collection);
    return memberAmong(members, aim.member)?.targets ?? [];
  }
  const { affordance } = aim;
  return (await affordancesOf(reading, frame, offer))
    .filter(
      ({ object }) => affordance === "only" || isAlike(object, affordance),
    )
    .map(({ target }) => target);
}
