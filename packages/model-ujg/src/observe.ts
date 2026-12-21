// Interprets the model's recognition definitions against one look at the interface, within the concrete scope of the
// occurrence that is concerned. Nothing is kept between two looks.
import type { Description, Query, Ref, View } from "./executor.ts";
import {
  isSameMember,
  presentationOf,
  stayOf,
  type Direction,
  type Frame,
  type Member,
  type OccurrenceId,
  type Offer,
  type Place,
  type Stay,
  type Unresolved,
} from "./frame.ts";
import {
  defaultEntryOf,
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

/** Finds the members that `stays` lie in again. Without the same member there is no scope, and never another one's. */
async function situate(
  reading: Reading,
  stays: readonly Stay[],
): Promise<Situated> {
  let situated = alone;
  for (const { id, member } of stays) {
    if (!member) continue;
    const shown = await membersIn(reading, member.collection, situated.scope);
    const [same, ...more] = shown.filter((item) => isSameMember(item, member));
    if (!same || more.length)
      throw new NotRecognized(
        `The member at ${id} cannot be resolved again, so its continuity is not known`,
      );
    situated = enterMember(reading.model, situated, same);
  }
  return situated;
}

/** The situation of the current stay `id`, or of what no stay presents. */
export const situationOf = async (
  reading: Reading,
  frame: Frame,
  id: OccurrenceId | undefined,
): Promise<Situated> =>
  id === undefined ? alone : situate(reading, presentationOf(frame, id));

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
  /** The first in presentation order when it is absent. */
  pick?: (members: readonly Observed[]) => Observed | undefined;
}>;

/** What a movement brings along to its destination. */
export type Arrival = Readonly<{
  toEntry?: Id;
  choice?: Choice | undefined;
  /** The member that is established where the movement leads. */
  current?: Member | undefined;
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

/** Recognizes what a movement establishes, and collects every object that it recognizes on the way. */
class Recognition {
  readonly seen = new Set<Ref>();
  private readonly reading: Reading;
  private readonly arrival: Arrival;

  constructor(reading: Reading, arrival: Arrival) {
    this.reading = reading;
    this.arrival = arrival;
  }

  async entry(entry: Id, situated: Situated): Promise<Place | Unresolved> {
    const { model } = this.reading;
    const { state } = nodeOf(model, entry, "JourneyEntry");
    const collection = model.nodes.get(state);
    if (!isOf(collection, "StateCollection"))
      return this.vertex(state, situated);
    const members = await membersIn(this.reading, state, situated.scope);
    for (const ref of members.flatMap(refsOf)) this.seen.add(ref);
    if (!members.length) {
      if (collection.emptyState === undefined)
        throw new NotRecognized(`${state} shows no member`);
      return this.vertex(collection.emptyState, situated);
    }
    if (this.arrival.choice?.collection === state)
      return this.member(await this.chosen(members, situated), situated);
    return members.length > 1
      ? { entry, collection: state }
      : this.member(members[0]!, situated);
  }

  async vertex(vertex: Id, situated: Situated): Promise<Place> {
    const { model } = this.reading;
    const bindings = bindingsOf(model, vertex);
    if (!bindings.length)
      throw new Error(`The model gives no way to recognize ${vertex}`);
    const recognized = await recognizeAll(
      this.reading,
      bindings,
      situated.scope,
    );
    if (!recognized.length)
      throw new NotRecognized(`${vertex} is not recognized`);
    for (const ref of recognized.flatMap(({ refs }) => refs))
      this.seen.add(ref);
    return this.contents(vertex, situated);
  }

  async member(member: Member, situated: Situated): Promise<Place> {
    for (const ref of refsOf(member)) this.seen.add(ref);
    const { model } = this.reading;
    const inside = enterMember(model, situated, member);
    return { ...(await this.contents(member.state, inside)), member };
  }

  /** The member that the choice selects among `members`. */
  async chosen(
    members: readonly Member[],
    situated: Situated,
  ): Promise<Member> {
    const { current, choice } = this.arrival;
    const qualifying: Observed[] = [];
    for (const member of members) {
      const inside = enterMember(this.reading.model, situated, member);
      const outcomes: Outcome[] = [];
      for (const condition of choice?.conditions ?? [])
        outcomes.push(await evaluate(this.reading, condition, inside));
      if (outcomes.every((outcome) => outcome === "holds"))
        qualifying.push(await observed(this.reading, member, current));
    }
    const picked = choice?.pick ? choice.pick(qualifying) : qualifying[0];
    if (!picked || !qualifying.includes(picked))
      throw new NotRecognized("No member qualifies for the choice");
    return picked.member;
  }

  private async contents(vertex: Id, situated: Situated): Promise<Place> {
    const { model } = this.reading;
    const node = nodeOf(model, vertex, "State", "CompositeState");
    const children: { journey: Id; at: Place | Unresolved }[] = [];
    for (const journey of isOf(node, "CompositeState") ? node.subjourneys : [])
      children.push({
        journey,
        at: await this.entry(
          entryInto(model, journey, this.arrival.toEntry),
          situated,
        ),
      });
    return { vertex, children };
  }
}

const entryInto = (model: Model, journey: Id, toEntry: Id | undefined): Id =>
  nodeOf(model, journey, "Journey").entries?.find((id) => id === toEntry) ??
  defaultEntryOf(model, journey);

/** Whether entering `vertex` enters `collection`, there or in a child Journey. */
export function entersCollection(
  model: Model,
  vertex: Id,
  collection: Id,
): boolean {
  if (vertex === collection) return true;
  const node = model.nodes.get(vertex);
  if (isOf(node, "StateCollection"))
    return node.memberState.some((state) =>
      entersCollection(model, state, collection),
    );
  return (
    isOf(node, "CompositeState") &&
    node.subjourneys.some((journey) =>
      nodeOf(model, journey, "Journey").entries?.some((entry) =>
        entersCollection(
          model,
          nodeOf(model, entry, "JourneyEntry").state,
          collection,
        ),
      ),
    )
  );
}

/** Where a movement leads. */
export type Destination =
  | Readonly<{ kind: "entry"; entry: Id }>
  | Readonly<{ kind: "vertex"; vertex: Id }>
  /** The same member again. */
  | Readonly<{ kind: "same"; member: Member }>
  | Readonly<{ kind: "other"; member: Member }>
  | Readonly<{ kind: "neighbor"; member: Member; direction: Direction }>;

/** The member directly after or before `member`. */
async function neighborOf(
  reading: Reading,
  member: Member,
  direction: Direction,
  scope: Scope,
): Promise<Member | undefined> {
  const members = await membersIn(reading, member.collection, scope);
  const index = members.findIndex((item) => isSameMember(item, member));
  if (index === -1)
    throw new NotRecognized("The member to start from is not shown");
  return members[index + (direction === "forward" ? 1 : -1)];
}

export type Arrived = Readonly<{
  place: Place | Unresolved;
  /** Every object that was recognized for it. */
  seen: readonly Ref[];
}>;

/** Recognizes `destination` where it is `situated`. */
export async function recognizeDestination(
  reading: Reading,
  situated: Situated,
  destination: Destination,
  arrival: Arrival,
): Promise<Arrived> {
  const recognition = new Recognition(reading, arrival);
  const place = await placeOf(
    reading,
    recognition,
    situated,
    destination,
    arrival,
  );
  return { place, seen: [...recognition.seen] };
}

async function placeOf(
  reading: Reading,
  recognition: Recognition,
  situated: Situated,
  destination: Destination,
  arrival: Arrival,
): Promise<Place | Unresolved> {
  if (destination.kind === "entry")
    return recognition.entry(destination.entry, situated);
  if (destination.kind === "vertex")
    return recognition.vertex(destination.vertex, situated);
  const { member } = destination;
  if (destination.kind === "neighbor") {
    const { direction } = destination;
    const found = await neighborOf(reading, member, direction, situated.scope);
    if (!found) throw new NotRecognized("There is no member beside it");
    return recognition.member(found, situated);
  }
  const shown = await membersIn(reading, member.collection, situated.scope);
  const isSame = destination.kind === "same";
  const members = shown.filter((item) => isSameMember(item, member) === isSame);
  if (!members.length)
    throw new NotRecognized(
      isSame ? "The member is not shown" : "No other member is shown",
    );
  const isChosen = arrival.choice?.collection === member.collection;
  if (members.length > 1 && !isChosen)
    throw new NotRecognized("Several members are shown and none was chosen");
  return recognition.member(
    isChosen ? await recognition.chosen(members, situated) : members[0]!,
    situated,
  );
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

/** What each of `refs` is called, for a record and to tell two looks apart. */
export async function describeAll(
  { view }: Reading,
  refs: readonly Ref[],
): Promise<ReadonlyMap<Ref, Description>> {
  const described = new Map<Ref, Description>();
  for (const ref of refs) described.set(ref, await view.describe(ref));
  return described;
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
  const situated = await situate(reading, stays);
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
