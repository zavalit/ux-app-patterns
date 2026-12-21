// Interprets the model's recognition definitions against one look at the interface, within the concrete scope of the
// occurrence that is concerned. Nothing is kept between two looks.
import type { Description, Query, Ref, View } from "./executor.ts";
import {
  isSameMember,
  presentationOf,
  stayOf,
  type Frame,
  type Member,
  type OccurrenceId,
  type Offer,
  type Place,
  type Stay,
  type Unresolved,
} from "./frame.ts";
import {
  entryInto,
  enters,
  isOf,
  nodeOf,
  nodesOf,
  type Id,
  type Model,
  type Node,
} from "./model.ts";

export type Reading = Readonly<{ model: Model; view: View }>;

/** The interface does not show what is needed. It may do so later. */
export class NotRecognized extends Error {
  override name = "NotRecognized";
}

/** The object that a locator stands for within an occurrence, instead of every object it could find. */
type Scope = ReadonlyMap<Id, Ref>;
const everywhere: Scope = new Map();

const contextsOf = (model: Model, locator: Id): readonly Id[] => {
  const node = nodeOf(model, locator, "AccessibleLocator", "CustomLocator");
  return (isOf(node, "AccessibleLocator") && node.contextLocators) || [];
};

/** `locator` and what it lies within, nearest first. */
function chainOf(model: Model, locator: Id): readonly Id[] {
  const chain = new Set([locator]);
  for (const id of chain)
    for (const context of contextsOf(model, id)) chain.add(context);
  return [...chain];
}

function messageOf(model: Model, meta: Id): string {
  const { defaultLocale } = nodeOf(model, meta, "MessageMeta");
  const message = nodesOf(model, "Message").find(
    ({ messageMeta, locale }) =>
      messageMeta === meta && locale === defaultLocale,
  );
  if (!message) throw new Error(`${meta} has no message in its default locale`);
  return message.messageValue;
}

function queryOf(model: Model, locator: Id, scope: Scope): Query {
  const ref = scope.get(locator);
  if (ref !== undefined) return { ref };
  const node = nodeOf(model, locator, "AccessibleLocator", "CustomLocator");
  if (isOf(node, "CustomLocator"))
    return { locator, extensions: node.extensions };
  const { role, accessibleName, accessibleDescription } = node;
  return {
    locator,
    ...(role !== undefined && { role }),
    ...(accessibleName !== undefined && {
      name: messageOf(model, accessibleName),
    }),
    ...(accessibleDescription !== undefined && {
      description: messageOf(model, accessibleDescription),
    }),
    features: Object.fromEntries(
      (node.accessibleFeatures ?? []).map((id) => {
        const feature = nodeOf(model, id, "AccessibleFeature");
        return [feature.accessibleFeatureName, feature.accessibleFeatureValue];
      }),
    ),
    relations: (node.accessibleRelations ?? []).map((id) => {
      const relation = nodeOf(model, id, "AccessibleRelation");
      return {
        type: relation.accessibleRelationType,
        target: queryOf(model, relation.targetLocator, scope),
      };
    }),
    within: contextsOf(model, locator).map((id) => queryOf(model, id, scope)),
  };
}

/** The objects that `locator` finds within `scope`; nothing when it cannot be evaluated. */
export const find = ({ model, view }: Reading, locator: Id, scope: Scope) =>
  view.find(queryOf(model, locator, scope));

type Binding = Node<"ObservationBinding">;

/** The bindings of every Surface of a State or Command. Each is a way of its own to recognize it. */
function bindingsOf(model: Model, graphNode: Id): readonly Binding[] {
  const surfaces = nodesOf(model, "Surface")
    .filter((surface) => surface.graphNode === graphNode)
    .map(({ id }) => id);
  return nodesOf(model, "ObservationBinding").filter(({ observeSurface }) =>
    surfaces.includes(observeSurface),
  );
}

type Recognized = Readonly<{ binding: Binding; refs: readonly Ref[] }>;

/** What `binding` recognizes, or nothing when its contract is not met. */
async function recognize(
  reading: Reading,
  binding: Binding,
  scope: Scope,
): Promise<Recognized | undefined> {
  let refs: readonly Ref[] | undefined;
  for (const locator of binding.locators) {
    const found = await find(reading, locator, scope);
    if (!found) return undefined;
    refs = refs?.filter((ref) => found.includes(ref)) ?? found;
  }
  const { expectedMatchCount: expected } = binding;
  const count = refs?.length ?? 0;
  const isMet = expected === undefined ? count > 0 : count === expected;
  return isMet ? { binding, refs: refs ?? [] } : undefined;
}

async function recognizeAll(
  reading: Reading,
  bindings: readonly Binding[],
  scope: Scope,
): Promise<readonly Recognized[]> {
  const recognized: Recognized[] = [];
  for (const binding of bindings) {
    const found = await recognize(reading, binding, scope);
    if (found) recognized.push(found);
  }
  return recognized;
}

/** The bindings that represent a member as a whole, not a part that they look for inside another of its objects. */
function representing(model: Model, state: Id): readonly Binding[] {
  const bindings = bindingsOf(model, state);
  const locators = bindings.flatMap((binding) => binding.locators);
  const isPart = (locator: Id) =>
    chainOf(model, locator)
      .slice(1)
      .some((context) => locators.includes(context));
  return bindings.filter((binding) => !binding.locators.some(isPart));
}

async function keyOf(
  { model, view }: Reading,
  objects: Member["objects"],
): Promise<string | undefined> {
  for (const { binding, ref } of objects) {
    const { surfaceInstanceResolver: resolver } = nodeOf(
      model,
      binding,
      "ObservationBinding",
    );
    if (resolver === undefined) continue;
    const { instanceKeyFeature } = nodeOf(
      model,
      resolver,
      "SurfaceInstanceResolver",
    );
    const { accessibleFeatureName } = nodeOf(
      model,
      instanceKeyFeature,
      "AccessibleFeature",
    );
    const key = await view.featureOf(ref, accessibleFeatureName);
    if (key === undefined)
      throw new NotRecognized(`${binding} found an object without its key`);
    return key;
  }
  return undefined;
}

/** The members that `collection` shows within `scope`, in presentation order. */
async function membersIn(
  reading: Reading,
  collection: Id,
  scope: Scope,
): Promise<readonly Member[]> {
  const { memberState } = nodeOf(reading.model, collection, "StateCollection");
  const members = new Map<Ref, Member>();
  for (const state of memberState) {
    const recognized = await recognizeAll(
      reading,
      representing(reading.model, state),
      scope,
    );
    const isSeveral = recognized.some(({ refs }) => refs.length !== 1);
    if (recognized.length > 1 && isSeveral)
      throw new Error(
        `Unsupported: ${state} is represented in several ways, and the model does not say which belong together`,
      );
    const found = recognized.map(({ binding, refs }) =>
      refs.map((ref) => ({ binding: binding.id, ref })),
    );
    // Several ways that each find one object are ways to recognize the same member.
    const each =
      found.length > 1
        ? [found.flat()]
        : found.flat().map((object) => [object]);
    for (const objects of each) {
      const [{ ref }] = objects as [Member["objects"][number]];
      if (members.has(ref))
        throw new Error(`One object represents two States of ${collection}`);
      const key = await keyOf(reading, objects);
      members.set(ref, {
        collection,
        state,
        objects,
        ...(key !== undefined && { key }),
      });
    }
  }
  const keys = [...members.values()].flatMap(({ key }) => key ?? []);
  if (new Set(keys).size !== keys.length)
    throw new NotRecognized(`Members of ${collection} have the same key`);
  const arranged = await reading.view.arrange([...members.keys()]);
  return arranged.map((ref) => members.get(ref)!);
}

const refsOf = ({ objects }: Member) => objects.map(({ ref }) => ref);

/** `scope` in which the locators that represent `member` stand for its objects. */
const within = (model: Model, scope: Scope, member: Member): Scope =>
  new Map([
    ...scope,
    ...member.objects.flatMap(({ binding, ref }) =>
      nodeOf(model, binding, "ObservationBinding").locators.map(
        (locator) => [locator, ref] as const,
      ),
    ),
  ]);

/** The concrete situation of an occurrence: its scope, and the members it is presented in, outermost first. */
export type Situated = Readonly<{ scope: Scope; members: readonly Member[] }>;
/** The situation of what is presented by itself. */
export const alone: Situated = { scope: everywhere, members: [] };

const enterMember = (
  model: Model,
  { scope, members }: Situated,
  member: Member,
): Situated => ({
  scope: within(model, scope, member),
  members: [...members, member],
});

/** Finds the members that `stays` lie in again; nothing when one is not shown. Another one never takes its place. */
async function situate(
  reading: Reading,
  stays: readonly Stay[],
): Promise<Situated | undefined> {
  let situated = alone;
  for (const { member } of stays) {
    if (!member) continue;
    const shown = await membersIn(reading, member.collection, situated.scope);
    const same = shown.find((item) => isSameMember(item, member));
    if (!same) return undefined;
    situated = enterMember(reading.model, situated, same);
  }
  return situated;
}

/** The situation of the current stay `id`, or of what no stay presents. */
export async function situationOf(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId | undefined,
): Promise<Situated> {
  if (id === undefined) return alone;
  const situated = await situate(reading, presentationOf(frame, id));
  if (!situated)
    throw new NotRecognized(
      `The member at ${id} cannot be resolved again, so its continuity is not known`,
    );
  return situated;
}

/** What is recognized of the current stay `id`. */
export async function recognizeStay(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId,
): Promise<readonly Recognized[]> {
  const { scope } = await situationOf(reading, frame, id);
  const { vertex } = stayOf(frame, id);
  return recognizeAll(reading, bindingsOf(reading.model, vertex), scope);
}

/** Whether the interface shows the current stay `id`. */
export async function isShown(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId,
): Promise<boolean> {
  const stays = presentationOf(frame, id);
  const situated = await situate(reading, stays);
  if (!situated) return false;
  const { vertex, member } = stays.at(-1)!;
  if (member) return true;
  const bindings = bindingsOf(reading.model, vertex);
  return (await recognizeAll(reading, bindings, situated.scope)).length > 0;
}

export type Outcome = "holds" | "fails" | "unknown";

/** Whether a Condition holds for the member of its collection that is concerned. */
export async function evaluate(
  reading: Reading,
  condition: Id,
  { scope, members }: Situated,
): Promise<Outcome> {
  const node = nodeOf(
    reading.model,
    condition,
    "Condition",
    "ObservableCondition",
  );
  if (!isOf(node, "ObservableCondition")) return "unknown";
  const member = members.findLast(
    ({ collection }) => collection === node.collection,
  );
  if (!member) return "unknown";
  let outcome: Outcome = "holds";
  for (const locator of node.locators) {
    const found = await find(reading, locator, scope);
    if (!found) outcome = "unknown";
    else if (!(await reading.view.inside(found, refsOf(member))).length)
      return "fails";
  }
  return outcome;
}

/** A member as a resolver sees it. */
export type Observed = Description &
  Readonly<{
    member: Member;
    state: Id;
    /** Whether it is the member that is established already. */
    isCurrent: boolean;
  }>;

async function observed(
  { view }: Reading,
  member: Member,
  current: Member | undefined,
): Promise<Observed> {
  return {
    ...(await view.describe(member.objects[0]!.ref)),
    member,
    state: member.state,
    isCurrent: current !== undefined && isSameMember(member, current),
  };
}

/** Which member an entry of `collection` is to establish: the one `pick` returns of those at which `conditions` hold. */
export type Choice = Readonly<{
  collection: Id;
  conditions?: readonly Id[];
  /** When it is absent, the member that is established already, or else the first in presentation order. */
  pick?: (members: readonly Observed[]) => Observed | undefined;
}>;

/** What a movement brings along to its destination. */
export type Arrival = Readonly<{
  toEntry?: Id | undefined;
  choice?: Choice | undefined;
  /** Where the Journey occurrence is established that the movement enters again. */
  established?: Stay | undefined;
}>;

/** The members that `collection` shows within `situated`. */
export async function observeMembers(
  reading: Reading,
  { scope }: Situated,
  collection: Id,
  current?: Member,
): Promise<readonly Observed[]> {
  const members: Observed[] = [];
  for (const member of await membersIn(reading, collection, scope))
    members.push(await observed(reading, member, current));
  return members;
}

/** The member that a movement establishes among `members`; nothing when that is still open. */
async function select(
  reading: Reading,
  { choice, established }: Arrival,
  collection: Id,
  members: readonly Member[],
  situated: Situated,
): Promise<Member | undefined> {
  const current = established?.member;
  if (choice?.collection !== collection)
    return (
      members.find((member) => isSameMember(member, current)) ??
      (members.length === 1 ? members[0] : undefined)
    );
  const { conditions = [], pick } = choice;
  const qualifying: Observed[] = [];
  for (const member of members) {
    const inside = enterMember(reading.model, situated, member);
    const outcomes: Outcome[] = [];
    for (const condition of conditions)
      outcomes.push(await evaluate(reading, condition, inside));
    if (outcomes.every((outcome) => outcome === "holds"))
      qualifying.push(await observed(reading, member, current));
  }
  const picked = pick
    ? pick(qualifying)
    : (qualifying.find(({ isCurrent }) => isCurrent) ?? qualifying[0]);
  if (!picked || !qualifying.includes(picked))
    throw new NotRecognized(`No member of ${collection} qualifies`);
  return picked.member;
}

/** Where a movement leads, as far as that is settled before it is made. */
export type Destination =
  | Readonly<{ kind: "entry"; entry: Id }>
  | Readonly<{ kind: "vertex"; vertex: Id }>
  | Readonly<{ kind: "member"; member: Member }>
  | Readonly<{ kind: "anotherMember"; than: Member }>;

/** Recognizes `destination` where it is `situated`. */
export async function recognizeDestination(
  reading: Reading,
  situated: Situated,
  destination: Destination,
  arrival: Arrival,
): Promise<Place | Unresolved> {
  if (destination.kind === "entry")
    return recognizeEntry(reading, situated, destination.entry, arrival);
  if (destination.kind === "vertex")
    return recognizeVertex(reading, situated, destination.vertex, arrival);
  const isFixed = destination.kind === "member";
  const known = isFixed ? destination.member : destination.than;
  const { collection } = known;
  const shown = await membersIn(reading, collection, situated.scope);
  const members = shown.filter((item) => isSameMember(item, known) === isFixed);
  const member = await select(reading, arrival, collection, members, situated);
  if (!member)
    throw new NotRecognized(
      `${members.length} members of ${collection} could be the destination`,
    );
  return placeOf(reading, situated, member, arrival);
}

async function recognizeEntry(
  reading: Reading,
  situated: Situated,
  entry: Id,
  arrival: Arrival,
): Promise<Place | Unresolved> {
  const { model } = reading;
  const { state } = nodeOf(model, entry, "JourneyEntry");
  const collection = model.nodes.get(state);
  if (!isOf(collection, "StateCollection"))
    return recognizeVertex(reading, situated, state, arrival);
  const members = await membersIn(reading, state, situated.scope);
  const member = await select(reading, arrival, state, members, situated);
  if (member) return placeOf(reading, situated, member, arrival);
  if (!members.length) {
    if (collection.emptyState === undefined)
      throw new NotRecognized(`${state} shows no member`);
    return recognizeVertex(reading, situated, collection.emptyState, arrival);
  }
  const { established } = arrival;
  if (established && enters(model, state, established.vertex))
    throw new NotRecognized(
      `${state} shows several members, and nothing says which one is established`,
    );
  return { entry, collection: state };
}

async function recognizeVertex(
  reading: Reading,
  situated: Situated,
  vertex: Id,
  arrival: Arrival,
): Promise<Place> {
  const bindings = bindingsOf(reading.model, vertex);
  if (!bindings.length)
    throw new Error(`The model gives no way to recognize ${vertex}`);
  if (!(await recognizeAll(reading, bindings, situated.scope)).length)
    throw new NotRecognized(`${vertex} is not recognized`);
  const children = await childrenOf(reading, situated, vertex, arrival);
  return { vertex, children };
}

async function placeOf(
  reading: Reading,
  situated: Situated,
  member: Member,
  arrival: Arrival,
): Promise<Place> {
  const { state: vertex } = member;
  const inside = enterMember(reading.model, situated, member);
  const children = await childrenOf(reading, inside, vertex, arrival);
  return { vertex, member, children };
}

async function childrenOf(
  reading: Reading,
  situated: Situated,
  vertex: Id,
  arrival: Arrival,
): Promise<Place["children"]> {
  const { model } = reading;
  const node = nodeOf(model, vertex, "State", "CompositeState");
  const children: Place["children"][number][] = [];
  for (const journey of isOf(node, "CompositeState") ? node.subjourneys : []) {
    const entry = entryInto(model, journey, arrival.toEntry);
    const at = await recognizeEntry(reading, situated, entry, arrival);
    children.push({ journey, at });
  }
  return children;
}

/** Those of `refs` that belong to the current member. A CustomLocator names no context, so only lying inside it tells. */
async function belonging(
  { model, view }: Reading,
  { members }: Situated,
  { member }: Stay,
  locators: readonly Id[],
  refs: readonly Ref[],
): Promise<readonly Ref[]> {
  const isCustom = locators.some((id) =>
    isOf(model.nodes.get(id), "CustomLocator"),
  );
  return member && isCustom ? view.inside(refs, refsOf(members.at(-1)!)) : refs;
}

/** The objects that `locator` finds from the current stay `id`. */
export async function findFrom(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId,
  locator: Id,
): Promise<readonly Ref[]> {
  const situated = await situationOf(reading, frame, id);
  const found = await find(reading, locator, situated.scope);
  if (!found)
    throw new Error(`Unsupported: this executor cannot interpret ${locator}`);
  return belonging(reading, situated, stayOf(frame, id), [locator], found);
}

export type Affordance = Description & Readonly<{ binding: Id; ref: Ref }>;

/** The State that owns a control: the nearest one whose representation the control is looked for in. */
function ownerOf(model: Model, { locators }: Binding): Id | undefined {
  for (const locator of locators.flatMap((id) => chainOf(model, id)))
    for (const binding of nodesOf(model, "ObservationBinding")) {
      if (!binding.locators.includes(locator)) continue;
      const { graphNode } = nodeOf(model, binding.observeSurface, "Surface");
      if (isOf(model.nodes.get(graphNode), "State", "CompositeState"))
        return graphNode;
    }
  return undefined;
}

/**
 * The objects that give `offer`'s Command at its source. Controls that belong to the source State come first, and
 * those of a State that the source does not lie in do not count.
 */
export async function affordancesOf(
  reading: Reading,
  frame: Frame,
  { relationship, source }: Offer,
): Promise<readonly Affordance[]> {
  const { model, view } = reading;
  if (!("command" in relationship) || relationship.command === undefined)
    return [];
  const stays = presentationOf(frame, source);
  const situated = await situationOf(reading, frame, source);
  const usable = bindingsOf(model, relationship.command)
    .map((binding) => ({ binding, owner: ownerOf(model, binding) }))
    .filter(
      ({ owner }) =>
        owner === undefined || stays.some(({ vertex }) => vertex === owner),
    );
  const stay = stays.at(-1)!;
  const own = usable.filter(({ owner }) => owner === stay.vertex);
  const affordances = new Map<Ref, Affordance>();
  for (const { binding } of own.length ? own : usable) {
    const recognized = await recognize(reading, binding, situated.scope);
    const refs = await belonging(
      reading,
      situated,
      stay,
      binding.locators,
      recognized?.refs ?? [],
    );
    for (const ref of refs)
      affordances.set(ref, {
        binding: binding.id,
        ref,
        ...(await view.describe(ref)),
      });
  }
  return [...affordances.values()];
}
