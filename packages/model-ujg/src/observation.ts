// Reads the model's own recognition definitions against a page: which vertex is there, which concrete members, and
// which objects offer a relationship. It holds nothing between two readings.
import {
  collectionOf,
  containersOf,
  positionAt,
  sameMember,
  type Destination,
  type Frame,
  type Member,
  type OccurrenceId,
  type Offer,
  type Place,
  type RecognizedObject,
} from "./frame.ts";
import {
  isOf,
  nodeOf,
  nodesOf,
  vertexOf,
  type Id,
  type Model,
  type Node,
} from "./model.ts";

/** An AccessibleLocator with everything it references resolved. */
export type AccessibleQuery = Readonly<{
  role: string;
  name?: string;
  features: Readonly<Record<string, string>>;
  owns: readonly AccessibleQuery[];
  within: readonly AccessibleQuery[];
}>;

/** What an executor can tell about its page. An object answers a request when it matches every query. */
export type Page = Readonly<{
  count(queries: readonly AccessibleQuery[]): Promise<number>;
  objects(
    queries: readonly AccessibleQuery[],
  ): Promise<readonly Omit<RecognizedObject, "binding">[]>;
}>;

/** A page that changed while it was read. It says nothing about what is there. */
export class Unsettled extends Error {}

/** The names of the concrete objects that some locators stand for here, so that a row's button is that row's. */
type Scope = ReadonlyMap<Id, string>;

export type RecognizedMember = Readonly<{ state: Id; member: Member }>;

const scopeOf = (
  model: Model,
  members: readonly Pick<Member, "objects">[],
): Scope =>
  new Map(
    members
      .flatMap(({ objects }) => objects)
      .flatMap(({ binding, name }) =>
        nodeOf(model, binding, "ObservationBinding").locators.map(
          (locator) => [locator, name] as const,
        ),
      ),
  );

const chainAt = (frame: Frame, stay: OccurrenceId) => {
  const { journey, within } = positionAt(frame, stay);
  return [...within, journey].map(({ at }) => at);
};

const membersAround = (frame: Frame, stay: OccurrenceId): readonly Member[] =>
  chainAt(frame, stay).flatMap(({ member }) => member ?? []);

function messageOf(model: Model, id: Id): string {
  const { defaultLocale } = nodeOf(model, id, "MessageMeta");
  const message = nodesOf(model, "Message").find(
    ({ messageMeta, locale }) => messageMeta === id && locale === defaultLocale,
  );
  if (!message) throw new Error(`${id} has no message in its default locale`);
  return message.messageValue;
}

function queryOf(model: Model, id: Id, scope: Scope): AccessibleQuery {
  const locator = nodeOf(model, id, "AccessibleLocator");
  if (locator.role === undefined || locator.accessibleDescription !== undefined)
    throw new Error(`Unsupported: ${id} is not recognized by role and name`);
  const name =
    scope.get(id) ??
    (locator.accessibleName && messageOf(model, locator.accessibleName));
  return {
    role: locator.role,
    ...(name === undefined ? {} : { name }),
    features: Object.fromEntries(
      (locator.accessibleFeatures ?? [])
        .map((feature) => nodeOf(model, feature, "AccessibleFeature"))
        .map((item) => [
          item.accessibleFeatureName,
          item.accessibleFeatureValue,
        ]),
    ),
    owns: (locator.accessibleRelations ?? []).map((relation) => {
      const { accessibleRelationType, targetLocator } = nodeOf(
        model,
        relation,
        "AccessibleRelation",
      );
      if (accessibleRelationType !== "owns")
        throw new Error(`Unsupported: ${relation} is not an owns relation`);
      return queryOf(model, targetLocator, scope);
    }),
    within: (locator.contextLocators ?? []).map((context) =>
      queryOf(model, context, scope),
    ),
  };
}

const queriesOf = (
  model: Model,
  { locators }: Node<"ObservationBinding" | "ObservableCondition">,
  scope: Scope,
) => locators.map((locator) => queryOf(model, locator, scope));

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
  model: Model,
  page: Page,
  vertex: Id,
  scope: Scope,
): Promise<boolean> {
  for (const binding of bindingsOf(model, vertex)) {
    const count = await page.count(queriesOf(model, binding, scope));
    if (isExpected(binding, count)) return true;
  }
  return false;
}

/** Whether `locator` is looked for inside one of `containers`. */
const liesWithin = (
  model: Model,
  locator: Id,
  containers: readonly Id[],
): boolean =>
  (nodeOf(model, locator, "AccessibleLocator").contextLocators ?? []).some(
    (context) =>
      containers.includes(context) || liesWithin(model, context, containers),
  );

/**
 * The bindings that recognize a member itself. One that looks inside the object of another, such as the button of a
 * row, finds a part of the same member.
 */
function memberBindings(model: Model, state: Id) {
  const bindings = bindingsOf(model, state);
  const locators = bindings.flatMap((binding) => binding.locators);
  return bindings.filter(
    (binding) =>
      !binding.locators.some((locator) => liesWithin(model, locator, locators)),
  );
}

async function membersOfState(
  model: Model,
  page: Page,
  collection: Id,
  state: Id,
  scope: Scope,
): Promise<readonly RecognizedMember[]> {
  const recognized: (readonly RecognizedObject[])[] = [];
  for (const binding of memberBindings(model, state)) {
    const objects = await page.objects(queriesOf(model, binding, scope));
    if (objects.length && isExpected(binding, objects.length))
      recognized.push(
        objects.map((item) => ({ binding: binding.id, ...item })),
      );
  }
  const several = recognized.find((objects) => objects.length > 1);
  if (several && recognized.length > 1)
    throw new Error(
      `Unsupported: several members of ${collection} are recognized in several ways, which the model does not relate`,
    );
  const members = several
    ? several.map((object) => [object])
    : recognized.length
      ? [recognized.flat()]
      : [];
  return members.map((objects) => ({ state, member: { collection, objects } }));
}

async function membersOf(
  model: Model,
  page: Page,
  collection: Id,
  scope: Scope,
): Promise<readonly RecognizedMember[]> {
  const found: RecognizedMember[] = [];
  for (const state of nodeOf(model, collection, "StateCollection").memberState)
    found.push(
      ...(await membersOfState(model, page, collection, state, scope)),
    );
  return found;
}

/** The members that the current occurrence of `collection` shows now. */
export function recognizeMembers(
  model: Model,
  page: Page,
  frame: Frame,
  collection: Id,
  stay: OccurrenceId,
): Promise<readonly RecognizedMember[]> {
  const around = membersAround(frame, stay).filter(
    (member) => member.collection !== collection,
  );
  return membersOf(model, page, collection, scopeOf(model, around));
}

/** Where something is established: the entry that was selected, if any, and the members it lies within. */
type Surroundings = Readonly<{ toEntry?: Id; members: readonly Member[] }>;

/** What is on the page inside `vertex`, once `vertex` itself was recognized there. */
async function establishInside(
  model: Model,
  page: Page,
  vertex: Id,
  { members, ...entering }: Surroundings,
  member?: Member,
): Promise<Place | undefined> {
  const node = nodeOf(model, vertex, "State", "CompositeState");
  const surroundings = {
    ...entering,
    members: member ? [...members, member] : members,
  };
  const children: { journey: Id; at: Place }[] = [];
  for (const journey of "subjourneys" in node ? node.subjourneys : []) {
    const at = await establishJourney(model, page, journey, surroundings);
    if (!at) return undefined;
    children.push({ journey, at });
  }
  return { vertex, ...(member && { member }), children };
}

/** What the entry of a collection establishes. Several members leave the entry unresolved. */
async function establishCollection(
  model: Model,
  page: Page,
  { id, emptyState }: Node<"StateCollection">,
  surroundings: Surroundings,
): Promise<Place | undefined> {
  const scope = scopeOf(model, surroundings.members);
  const [only, ...more] = await membersOf(model, page, id, scope);
  if (more.length) return { vertex: id, children: [] };
  if (only)
    return establishInside(model, page, only.state, surroundings, only.member);
  return emptyState && (await isRecognized(model, page, emptyState, scope))
    ? establishInside(model, page, emptyState, surroundings)
    : undefined;
}

async function establishVertex(
  model: Model,
  page: Page,
  vertex: Id,
  surroundings: Surroundings,
): Promise<Place | undefined> {
  const node = vertexOf(model, vertex);
  if (isOf(node, ["StateCollection"]))
    return establishCollection(model, page, node, surroundings);
  if (collectionOf(model, vertex))
    throw new Error(`Unsupported: a movement names the member State ${vertex}`);
  const scope = scopeOf(model, surroundings.members);
  return (await isRecognized(model, page, vertex, scope))
    ? establishInside(model, page, vertex, surroundings)
    : undefined;
}

function establishJourney(
  model: Model,
  page: Page,
  journey: Id,
  surroundings: Surroundings,
): Promise<Place | undefined> {
  const { entries, defaultEntry } = nodeOf(model, journey, "Journey");
  const entry =
    entries.find((id) => id === surroundings.toEntry) ?? defaultEntry;
  if (entry === undefined)
    throw new Error(`Unsupported: ${journey} leaves its entry open`);
  const { state } = nodeOf(model, entry, "JourneyEntry");
  return establishVertex(model, page, state, surroundings);
}

/** What the default entry of `journey` establishes on a page that was just opened. */
export const recognizeJourney = (model: Model, page: Page, journey: Id) =>
  establishJourney(model, page, journey, { members: [] });

/** What `offer`'s destination is on the page now, or nothing while it is not recognized. */
export async function recognizeDestination(
  model: Model,
  page: Page,
  frame: Frame,
  offer: Offer,
  { vertex, toEntry, same, other }: Exclude<Destination, { exit: Id }>,
): Promise<Place | undefined> {
  const surroundings = {
    ...(toEntry === undefined ? {} : { toEntry }),
    members: containersOf(model, frame, offer).flatMap(
      ({ at }) => at.member ?? [],
    ),
  };
  if (same) {
    const members = await membersOf(
      model,
      page,
      same.collection,
      scopeOf(model, surroundings.members),
    );
    const there = members.some(
      ({ state, member }) => state === vertex && sameMember(member, same),
    );
    return there
      ? establishInside(model, page, vertex, surroundings, same)
      : undefined;
  }
  const place = await establishVertex(model, page, vertex, surroundings);
  const another = place?.member && !sameMember(place.member, other);
  return other && !another ? undefined : place;
}

/**
 * Whether a stay is on the page now, with everything it lies within: an absence that a binding expects says nothing
 * once the occurrence around it is gone.
 */
export async function isPresent(
  model: Model,
  page: Page,
  frame: Frame,
  stay: OccurrenceId,
): Promise<boolean> {
  const chain = chainAt(frame, stay);
  for (const [index, { vertex, member }] of chain.entries()) {
    const around = chain.slice(0, index).flatMap((at) => at.member ?? []);
    const scope = scopeOf(model, member ? [...around, member] : around);
    const unresolved = isOf(vertexOf(model, vertex), ["StateCollection"]);
    if (!unresolved && !(await isRecognized(model, page, vertex, scope)))
      return false;
  }
  return true;
}

/** The vertex whose object a command's locator is looked for in, if its context is one. */
function vertexAround(model: Model, locator: Id): Id | undefined {
  const { contextLocators = [] } = nodeOf(model, locator, "AccessibleLocator");
  for (const context of contextLocators) {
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

/** The ways to recognize a command that belong to `stay`. A folder row's link is not a way to act on another State. */
function commandBindings(model: Model, frame: Frame, command: Id, stay: Id) {
  const vertices = chainAt(frame, stay).map(({ vertex }) => vertex);
  return bindingsOf(model, command).filter(({ locators }) =>
    locators
      .map((locator) => vertexAround(model, locator))
      .every((vertex) => vertex === undefined || vertices.includes(vertex)),
  );
}

/** The objects through which the command of `offer` can be given now. */
export async function recognizeAffordances(
  model: Model,
  page: Page,
  frame: Frame,
  { relationship, source }: Offer,
): Promise<readonly RecognizedObject[]> {
  if (!("command" in relationship) || relationship.command === undefined)
    return [];
  const scope = scopeOf(model, membersAround(frame, source));
  const found: RecognizedObject[] = [];
  for (const binding of commandBindings(
    model,
    frame,
    relationship.command,
    source,
  )) {
    const objects = await page.objects(queriesOf(model, binding, scope));
    if (isExpected(binding, objects.length))
      found.push(...objects.map((item) => ({ binding: binding.id, ...item })));
  }
  return found;
}

/** The queries that find `object` among the affordances of `source`. */
export const queriesFor = (
  model: Model,
  frame: Frame,
  source: OccurrenceId,
  object: RecognizedObject,
) =>
  queriesOf(
    model,
    nodeOf(model, object.binding, "ObservationBinding"),
    new Map([
      ...scopeOf(model, membersAround(frame, source)),
      ...scopeOf(model, [{ objects: [object] }]),
    ]),
  );

/** Whether a Condition holds at `stay`; nothing when the model gives no way to observe that there. */
export async function observeCondition(
  model: Model,
  page: Page,
  frame: Frame,
  stay: OccurrenceId,
  id: Id,
): Promise<boolean | undefined> {
  const condition = nodeOf(model, id, "Condition", "ObservableCondition");
  if (condition.type === "Condition") return undefined;
  const members = membersAround(frame, stay);
  const member = members.find(
    ({ collection }) => collection === condition.collection,
  );
  if (!member) return undefined;
  const containers = [...scopeOf(model, [member]).keys()];
  if (!condition.locators.every((item) => liesWithin(model, item, containers)))
    return undefined;
  for (const query of queriesOf(model, condition, scopeOf(model, members)))
    if (!(await page.count([query]))) return false;
  return true;
}
