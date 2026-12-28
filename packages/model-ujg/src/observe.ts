// All observation is local to one executor read using authored/portable locators only.
import {
  holds,
  meetsCount,
  Missing,
  observe,
  type Description,
  type Expectation,
  type ExpectationQuery,
  type Locator,
  type Predicate,
  type View,
} from "@ux-app-patterns/execution-model";
import {
  arrivalsAt,
  isStay,
  locatorKey,
  presentationOf,
  sameMember,
  stayOf,
  type Arrival,
  type childEntriesOf,
  type Direction,
  type Edit,
  type Entry,
  type Frame,
  type Member,
  type OccurrenceId,
  type Stay,
} from "./frame.ts";
import {
  allSurfaceBindingsOf,
  assertNever,
  bindingsOf,
  classifyCondition,
  describeVertex,
  isCollection,
  locatorOf,
  memberBindingsOf,
  memberLocatorsOf,
  memberStatesOf,
  type BindingDescriptor,
  type Id,
  type Model,
  type SurfaceTargetKind,
} from "./model.ts";

export class NotRecognized extends Missing {}
export type Reading = Readonly<{
  model: Model;
  view: View;
}>;

export type ConditionResult =
  | Readonly<{ kind: "holds"; expectations: readonly Expectation[] }>
  | Readonly<{ kind: "fails" }>
  | Readonly<{ kind: "unknown" }>;

export type ObservedContext = Readonly<{
  context: Context;
  expectations: readonly Expectation[];
}>;

export type ChosenCandidate = Readonly<{
  candidate: Candidate;
  expectations: readonly Expectation[];
}>;

export type Arrived = Readonly<{
  arrival: Arrival;
  context: Context;
  expectations: readonly Expectation[];
}>;

type Bound =
  | Readonly<{ kind: "matched"; locator: Locator }>
  | Readonly<{ kind: "unmatched" }>;
type Scope = ReadonlyMap<Id, Bound>;
export type Context = Readonly<{
  scope: Scope;
  collections: ReadonlySet<Id>;
}>;
export const alone: Context = { scope: new Map(), collections: new Set() };

// --- 1. Portable Locator & Predicate Compilation ---

function compileLocator(
  model: Model,
  locator: Id,
  scope: Scope,
): Locator | "unmatched" {
  const bound = scope.get(locator);
  if (bound) return bound.kind === "matched" ? bound.locator : "unmatched";
  const descriptor = locatorOf(model, locator);
  const within: Locator[] = [];
  for (const id of descriptor.within) {
    const compiled = compileLocator(model, id, scope);
    if (compiled === "unmatched") return "unmatched";
    within.push(compiled);
  }
  switch (descriptor.kind) {
    case "custom":
      return {
        kind: "custom",
        locator,
        extensions: descriptor.extensions,
        within,
      };
    case "accessible": {
      const relations: { type: string; target: Locator }[] = [];
      for (const { type, target } of descriptor.relations) {
        const compiled = compileLocator(model, target, scope);
        if (compiled === "unmatched") return "unmatched";
        relations.push({ type, target: compiled });
      }
      return {
        kind: "accessible",
        locator,
        ...(descriptor.role !== undefined && { role: descriptor.role }),
        ...(descriptor.name !== undefined && { name: descriptor.name }),
        ...(descriptor.description !== undefined && {
          description: descriptor.description,
        }),
        features: descriptor.features,
        relations,
        within,
      };
    }
    default:
      return assertNever(descriptor, "Unexpected locator");
  }
}

function unboundLocatorOf(model: Model, locator: Id): Locator {
  const compiled = compileLocator(model, locator, alone.scope);
  if (compiled === "unmatched")
    throw new Error(`Unexpected unmatched unbound locator ${locator}`);
  return compiled;
}

export type ObservationEntry = Readonly<{
  binding: Id;
  subject: Id;
  label: string;
  kind: SurfaceTargetKind;
  locators: readonly Locator[];
}>;

/** Compiles every ObservationBinding in `model` into labelled portable locators. */
export function observationEntriesOf(
  model: Model,
): readonly ObservationEntry[] {
  return allSurfaceBindingsOf(model).map((entry) => ({
    binding: entry.binding,
    subject: entry.subject,
    label: entry.label,
    kind: entry.kind,
    locators: entry.locators.map((id) => unboundLocatorOf(model, id)),
  }));
}

function compilePredicate(
  model: Model,
  locators: readonly Id[],
  scope: Scope,
  count?: number,
): Predicate | "unmatched" {
  const compiled: Locator[] = [];
  for (const id of locators) {
    const next = compileLocator(model, id, scope);
    if (next === "unmatched") return "unmatched";
    compiled.push(next);
  }
  return {
    locators: compiled,
    ...(count !== undefined && { count }),
  };
}

/** The objects that `locator` finds; undefined when it cannot be evaluated. */
export async function find(
  { model, view }: Reading,
  locator: Id,
): Promise<readonly Description[] | undefined> {
  const result = await view.match({
    locators: [unboundLocatorOf(model, locator)],
  });
  return result.kind === "matched" ? result.items : undefined;
}

// --- 2. View Observation & Portable Member Narrowing ---

type Match = Readonly<{
  binding: BindingDescriptor;
  locators: readonly Locator[];
  items: readonly Description[];
}>;
export type Candidate = Readonly<{
  member: Member;
  bindings: readonly BindingDescriptor[];
}>;
export type Observed = Description &
  Readonly<{
    member: Member;
    state: Id;
    isCurrent: boolean;
  }>;
export type Choice = Readonly<{
  collection: Id;
  conditions?: readonly Id[];
  pick?: (members: readonly Observed[]) => Observed | undefined;
}>;
export type Affordance = Description &
  Readonly<{ binding: Id; locators?: readonly Locator[] }>;
export type Aim = Description & Readonly<{ locators: readonly Locator[] }>;
export type Outcome = "holds" | "fails" | "unknown";

async function matchBinding(
  reading: Reading,
  binding: BindingDescriptor,
  scope: Scope,
) {
  const compiled = compilePredicate(
    reading.model,
    binding.locators,
    scope,
    binding.expectedMatchCount,
  );
  if (compiled === "unmatched")
    return { kind: "unmatched" as const, locators: [] as readonly Locator[] };
  const outcome = await observe(reading.view, compiled);
  return { ...outcome, locators: compiled.locators };
}

async function evaluateBindings(
  reading: Reading,
  alternatives: readonly BindingDescriptor[],
  subject: Id,
  scope: Scope,
): Promise<readonly Match[]> {
  const result: Match[] = [];
  let supported = false;
  for (const binding of alternatives) {
    const outcome = await matchBinding(reading, binding, scope);
    switch (outcome.kind) {
      case "unknown":
        break;
      case "unmatched":
        supported = true;
        break;
      case "matched":
        supported = true;
        result.push({
          binding,
          locators: outcome.locators,
          items: outcome.items,
        });
        break;
      default:
        assertNever(outcome, "Unexpected observation");
    }
  }
  if (alternatives.length && !supported)
    throw new Error(`Unsupported: no binding of ${subject} can be evaluated`);
  return result;
}

export async function matches(
  reading: Reading,
  node: Id,
  scope: Scope,
): Promise<readonly Match[]> {
  return evaluateBindings(
    reading,
    bindingsOf(reading.model, node),
    node,
    scope,
  );
}

const memberStateMatches = (reading: Reading, state: Id, scope: Scope) =>
  evaluateBindings(
    reading,
    memberBindingsOf(reading.model, state),
    state,
    scope,
  );

/** Narrows an authored locator to uniquely identify one concrete rendered object without synthetic URNs. */
async function narrowLocator(
  view: View,
  base: Locator,
  item: Description,
  totalMatches: number,
): Promise<Locator | undefined> {
  if (base.kind === "accessible" && item.name !== undefined) {
    const named: Locator = { ...base, name: item.name, unique: true };
    const check = await view.match({ locators: [named] });
    return check.kind === "matched" && check.count === 1 ? named : undefined;
  }
  if (totalMatches === 1) {
    const unique: Locator = { ...base, unique: true };
    const check = await view.match({ locators: [unique] });
    return check.kind === "matched" && check.count === 1 ? unique : undefined;
  }
  return undefined;
}

async function narrowGroup(
  view: View,
  locators: readonly Locator[],
  item: Description,
  totalMatches: number,
): Promise<readonly Locator[] | undefined> {
  if (!locators.length) return undefined;
  const narrowed: Locator[] = [];
  for (const base of locators) {
    const one = await narrowLocator(view, base, item, totalMatches);
    if (one) narrowed.push(one);
  }
  if (!narrowed.length) return undefined;
  const check = await view.match({ locators: narrowed });
  return check.kind === "matched" && check.count === 1 ? narrowed : undefined;
}

/** The members that are shown. A binding finds none unless it finds as many objects as it expects. */
export async function candidates(
  reading: Reading,
  collection: Id,
  context: Context,
): Promise<readonly Candidate[]> {
  const { model, view } = reading;
  const specs: {
    state: Id;
    binding: BindingDescriptor;
    query: ExpectationQuery;
  }[] = [];
  for (const state of memberStatesOf(model, collection)) {
    for (const binding of memberBindingsOf(model, state)) {
      const compiled = compilePredicate(model, binding.locators, context.scope);
      if (compiled !== "unmatched") {
        specs.push({
          state,
          binding,
          query: { locators: compiled.locators },
        });
      }
    }
  }
  if (!specs.length) return [];

  if (view.matchOrdered) {
    const ordered = await view.matchOrdered(specs.map((spec) => spec.query));
    if (ordered.kind === "unknown")
      throw new Error(
        `Unsupported: no binding of ${collection} can be evaluated`,
      );
    const groupCounts = new Map<number, number>();
    for (const item of ordered.items) {
      for (const group of item.groups)
        groupCounts.set(group, (groupCounts.get(group) ?? 0) + 1);
    }
    const result: Candidate[] = [];
    const isMet = (group: number) =>
      meetsCount(
        specs[group]!.binding.expectedMatchCount,
        groupCounts.get(group) ?? 0,
      );
    for (const item of ordered.items) {
      const groups = item.groups.filter(isMet);
      const [primaryIndex] = groups;
      if (primaryIndex === undefined) continue;
      const matchedSpecs = groups.map((index) => specs[index]!);
      const states = new Set(matchedSpecs.map((spec) => spec.state));
      if (states.size > 1)
        throw new Error(`One object represents two States of ${collection}`);
      const primary = specs[primaryIndex]!;
      const base = primary.query.locators[0]!;
      const locator = await narrowLocator(
        view,
        base,
        item.description,
        groupCounts.get(primaryIndex) ?? 0,
      );
      if (!locator)
        throw new NotRecognized(
          `A concrete member of ${collection} has no unique portable locator`,
        );
      result.push({
        member: {
          collection,
          state: primary.state,
          locator,
          ...(item.description.name !== undefined && {
            name: item.description.name,
          }),
        },
        bindings: matchedSpecs.map((spec) => spec.binding),
      });
    }
    return result;
  }

  // Fallback when View does not provide matchOrdered (e.g. single-state test stubs).
  const result: Candidate[] = [];
  for (const spec of specs) {
    const matched = await view.match(spec.query);
    if (
      matched.kind !== "matched" ||
      !meetsCount(spec.binding.expectedMatchCount, matched.count)
    )
      continue;
    for (const description of matched.items) {
      const locator = await narrowLocator(
        view,
        spec.query.locators[0]!,
        description,
        matched.count,
      );
      if (!locator)
        throw new NotRecognized(
          `A concrete member of ${collection} has no unique portable locator`,
        );
      result.push({
        member: {
          collection,
          state: spec.state,
          locator,
          ...(description.name !== undefined && { name: description.name }),
        },
        bindings: [spec.binding],
      });
    }
  }
  return result;
}

async function hasRecognizedMember(
  reading: Reading,
  collection: Id,
  context: Context,
): Promise<boolean> {
  for (const state of memberStatesOf(reading.model, collection)) {
    const found = await memberStateMatches(reading, state, context.scope);
    if (found.some(({ items }) => items.length > 0)) return true;
  }
  return false;
}

/** How many objects `binding` and the locator of `member` both find; none unless the binding is met as a whole. */
async function sharedWith(
  reading: Reading,
  binding: BindingDescriptor,
  member: Member,
  scope: Scope,
): Promise<number> {
  const { model, view } = reading;
  const count = binding.expectedMatchCount;
  const compiled = compilePredicate(model, binding.locators, scope, count);
  if (compiled === "unmatched") return 0;
  // Without a count, the shared object alone shows that the binding is met.
  if (count !== undefined && (await observe(view, compiled)).kind !== "matched")
    return 0;
  const shared = await view.match({
    locators: [...compiled.locators, member.locator],
  });
  return shared.kind === "matched" ? shared.count : 0;
}

async function assertExclusiveMember(
  reading: Reading,
  member: Member,
  scope: Scope,
): Promise<void> {
  for (const state of memberStatesOf(reading.model, member.collection)) {
    if (state === member.state) continue;
    for (const binding of memberBindingsOf(reading.model, state))
      if ((await sharedWith(reading, binding, member, scope)) > 0)
        throw new Error(
          `One object represents two States of ${member.collection}`,
        );
  }
}

export function extend(
  model: Model,
  context: Context,
  candidate: Candidate,
): Context {
  const { member, bindings } = candidate;
  const scope = new Map(context.scope);
  for (const locator of memberLocatorsOf(model, member.collection))
    scope.set(locator, { kind: "unmatched" });
  for (const binding of bindings)
    for (const locator of binding.locators)
      scope.set(locator, { kind: "matched", locator: member.locator });
  return {
    scope,
    collections: new Set([...context.collections, member.collection]),
  };
}

type ConditionEvaluation =
  | Readonly<{ kind: "holds"; predicates: readonly Predicate[] }>
  | Readonly<{ kind: "fails" }>
  | Readonly<{ kind: "unknown" }>;

async function evaluateCondition(
  reading: Reading,
  condition: Id,
  context: Context,
): Promise<ConditionEvaluation> {
  const descriptor = classifyCondition(reading.model, condition);
  if (descriptor.kind !== "observable") return { kind: "unknown" };
  if (
    descriptor.collection !== undefined &&
    !context.collections.has(descriptor.collection)
  )
    return { kind: "unknown" };
  let unknown = false;
  const predicates: Predicate[] = [];
  for (const locator of descriptor.locators) {
    const compiled = compileLocator(reading.model, locator, context.scope);
    if (compiled === "unmatched") return { kind: "fails" };
    const matched = await reading.view.match({ locators: [compiled] });
    if (matched.kind === "unknown") unknown = true;
    else if (matched.count === 0) return { kind: "fails" };
    else predicates.push({ locators: [compiled] });
  }
  return unknown ? { kind: "unknown" } : { kind: "holds", predicates };
}

export async function evaluate(
  reading: Reading,
  condition: Id,
  context: Context,
): Promise<Outcome> {
  return (await evaluateCondition(reading, condition, context)).kind;
}

export async function describeMember(
  reading: Reading,
  member: Member,
  current?: Member,
): Promise<Observed> {
  const matched = await reading.view.match({ locators: [member.locator] });
  const description =
    matched.kind === "matched" && matched.items[0]
      ? matched.items[0]
      : member.name !== undefined
        ? { name: member.name }
        : {};
  return {
    ...description,
    member,
    state: member.state,
    isCurrent: sameMember(member, current),
  };
}

export async function observeMembers(
  reading: Reading,
  context: Context,
  collection: Id,
  current?: Member,
): Promise<readonly Observed[]> {
  const found = await candidates(reading, collection, context);
  return Promise.all(
    found.map(({ member }) => describeMember(reading, member, current)),
  );
}

// --- 3. Pure Expectation Derivation & Frame-Situated Observation ---

function expectationOf(
  subject: Id,
  predicate: Predicate,
  absent?: true,
): Expectation {
  return {
    subject,
    ...predicate,
    ...(absent && { absent }),
  };
}

function matchedPredicateOf(
  model: Model,
  binding: BindingDescriptor,
  scope: Scope,
): Predicate {
  const compiled = compilePredicate(
    model,
    binding.locators,
    scope,
    binding.expectedMatchCount,
  );
  if (compiled === "unmatched")
    throw new Error(
      `Cannot derive expectation for unmatched binding ${binding.id}`,
    );
  return compiled;
}

function memberExpectations(
  model: Model,
  candidate: Candidate,
  scope: Scope,
): readonly Expectation[] {
  const binding = candidate.bindings[0]!;
  return [
    expectationOf(candidate.member.state, {
      locators: [candidate.member.locator],
      count: 1,
    }),
    ...(binding.expectedMatchCount !== undefined
      ? [expectationOf(binding.id, matchedPredicateOf(model, binding, scope))]
      : []),
  ];
}

function absentExpectations(model: Model, vertex: Id): readonly Expectation[] {
  return bindingsOf(model, vertex).map((binding) =>
    expectationOf(
      vertex,
      matchedPredicateOf(model, binding, alone.scope),
      true,
    ),
  );
}

export async function observeCondition(
  reading: Reading,
  condition: Id,
  context: Context,
): Promise<ConditionResult> {
  const result = await evaluateCondition(reading, condition, context);
  if (result.kind !== "holds") return result;
  return {
    kind: "holds",
    expectations: result.predicates.map((predicate) =>
      expectationOf(condition, predicate),
    ),
  };
}

export async function verifyAbsent(
  reading: Reading,
  vertex: Id,
): Promise<readonly Expectation[]> {
  const expectations = absentExpectations(reading.model, vertex);
  for (const expectation of expectations) {
    if (!(await holds(reading.view, expectation)))
      throw new NotRecognized(
        `${vertex} cannot be checked with portable locators`,
      );
  }
  return expectations;
}

export async function choose(
  reading: Reading,
  context: Context,
  collection: Id,
  found: readonly Candidate[],
  current?: Member,
  choice?: Choice,
): Promise<ChosenCandidate | undefined> {
  if (choice?.collection !== collection) {
    const picked =
      found.find(({ member }) => sameMember(member, current)) ??
      (found.length === 1 ? found[0] : undefined);
    return picked ? { candidate: picked, expectations: [] } : undefined;
  }
  const eligible: {
    candidate: Candidate;
    observed: Observed;
    expectations: readonly Expectation[];
  }[] = [];
  for (const candidate of found) {
    const scoped = extend(reading.model, context, candidate);
    const evaluations = await Promise.all(
      (choice.conditions ?? []).map((id) =>
        observeCondition(reading, id, scoped),
      ),
    );
    if (evaluations.every((result) => result.kind === "holds"))
      eligible.push({
        candidate,
        observed: await describeMember(reading, candidate.member, current),
        expectations: evaluations.flatMap((result) =>
          result.kind === "holds" ? result.expectations : [],
        ),
      });
  }
  const offered = eligible.map(({ observed }) => observed);
  const selected = choice.pick
    ? choice.pick(offered)
    : (offered.find((item) => item.isCurrent) ?? offered[0]);
  const chosen = eligible.find(({ observed }) => observed === selected);
  if (!chosen)
    throw new NotRecognized(
      `No member of ${collection} qualifies${choice.conditions?.length ? `: ${choice.conditions.join(", ")}` : ""}`,
    );
  return {
    candidate: chosen.candidate,
    expectations: chosen.expectations,
  };
}

async function isTargetRecognized(
  reading: Reading,
  target: Id,
  context: Context,
): Promise<boolean> {
  const vertex = describeVertex(reading.model, target);
  switch (vertex.kind) {
    case "collection":
      return (
        (await hasRecognizedMember(reading, vertex.id, context)) ||
        (vertex.emptyState !== undefined &&
          (await matches(reading, vertex.emptyState, context.scope)).length > 0)
      );
    case "state":
    case "composite":
      return (await matches(reading, vertex.id, context.scope)).length > 0;
    default:
      return assertNever(vertex, "Unexpected vertex");
  }
}

/** The entry with which `journey` begins on the page. */
export async function selectEntry(
  reading: Reading,
  { journey, entries }: ReturnType<typeof childEntriesOf>[number],
  context: Context,
): Promise<Entry> {
  const [single] = entries;
  if (entries.length === 1 && single) return single;
  const probes = await Promise.all(
    entries.map(async (entry) => ({
      entry,
      recognized: await isTargetRecognized(reading, entry.target, context),
    })),
  );
  const recognized = probes
    .filter((probe) => probe.recognized)
    .map(({ entry }) => entry);
  const [only] = recognized;
  if (recognized.length !== 1 || !only)
    throw new NotRecognized(
      `${journey} has ${recognized.length} recognized entries; exactly one is required`,
    );
  return only;
}

export async function situationOf(
  reading: Reading,
  frame: Frame,
  id?: OccurrenceId,
): Promise<ObservedContext> {
  let context = alone;
  const expectations: Expectation[] = [];
  for (const stay of id ? presentationOf(frame, id) : []) {
    const { member } = stay;
    if (!member) continue;
    const matched = await reading.view.match({ locators: [member.locator] });
    if (matched.kind !== "matched" || matched.count !== 1)
      throw new NotRecognized(`The member at ${id} is no longer recognized`);
    await assertExclusiveMember(reading, member, context.scope);
    const matchingBindings: BindingDescriptor[] = [];
    for (const binding of memberBindingsOf(reading.model, member.state))
      if ((await sharedWith(reading, binding, member, context.scope)) === 1)
        matchingBindings.push(binding);
    if (!matchingBindings.length)
      throw new NotRecognized(`The member at ${id} is no longer recognized`);
    const candidate: Candidate = { member, bindings: matchingBindings };
    expectations.push(
      ...memberExpectations(reading.model, candidate, context.scope),
    );
    context = extend(reading.model, context, candidate);
  }
  return { context, expectations };
}

export async function verifyStay(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId,
  label = id,
): Promise<ObservedContext> {
  const { context, expectations } = await situationOf(reading, frame, id);
  const stay = stayOf(frame, id);
  if (stay.member) return { context, expectations };
  const [recognized] = await matches(reading, stay.vertex, context.scope);
  if (!recognized) throw new NotRecognized(`${label} is not shown`);
  return {
    context,
    expectations: [
      ...expectations,
      expectationOf(
        stay.vertex,
        matchedPredicateOf(reading.model, recognized.binding, context.scope),
      ),
    ],
  };
}

export async function isShown(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId,
): Promise<boolean> {
  try {
    await verifyStay(reading, frame, id);
    return true;
  } catch (error) {
    if (error instanceof NotRecognized) return false;
    throw error;
  }
}

export async function describeStay(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId,
): Promise<readonly (Description & Readonly<{ binding: Id }>)[]> {
  const {
    context: { scope },
  } = await situationOf(reading, frame, id);
  const found = await matches(reading, stayOf(frame, id).vertex, scope);
  if (!found.length) throw new NotRecognized(`${id} is not shown`);
  return found.flatMap(({ binding, items }) =>
    items.map((description) => ({ binding: binding.id, ...description })),
  );
}

export async function adjacentTarget(
  reading: Reading,
  frame: Frame,
  stay: Stay,
  member: Member,
  direction: Direction,
): Promise<Readonly<{ member: Member; aim: Aim }>> {
  const { context: parentContext } = await situationOf(
    reading,
    frame,
    stay.invocation ? undefined : stay.parent,
  );
  const members = await candidates(reading, member.collection, parentContext);
  const index = members.findIndex((item) => sameMember(item.member, member));
  const target = members[index + (direction === "forward" ? 1 : -1)];
  if (index < 0 || !target)
    throw new NotRecognized("There is no adjacent member");
  const matched = await reading.view.match({
    locators: [target.member.locator],
  });
  const description =
    matched.kind === "matched" ? (matched.items[0] ?? {}) : {};
  return {
    member: target.member,
    aim: {
      ...description,
      locators: [target.member.locator],
    },
  };
}

export async function affordancesOf(
  reading: Reading,
  command: Id,
  context: Context,
): Promise<readonly Affordance[]> {
  const byKey = new Map<string, Affordance>();
  const unaddressable: Affordance[] = [];
  for (const { binding, locators, items } of await matches(
    reading,
    command,
    context.scope,
  )) {
    for (const item of items) {
      const narrowed = await narrowGroup(
        reading.view,
        locators,
        item,
        items.length,
      );
      if (narrowed) {
        byKey.set(locatorKey(narrowed), {
          binding: binding.id,
          locators: narrowed,
          ...item,
        });
      } else {
        unaddressable.push({ binding: binding.id, ...item });
      }
    }
  }
  return [...byKey.values(), ...unaddressable];
}

/** The State of an arrival that is no member: the target itself, or the empty State of a collection. */
function plainStateOf(arrival: Arrival): Id | undefined {
  switch (arrival.kind) {
    case "state":
      return arrival.vertex;
    case "current":
      return arrival.stay.member ? undefined : arrival.stay.vertex;
    case "member":
    case "open":
      return undefined;
    default:
      return assertNever(arrival, "Unexpected arrival");
  }
}

/** Which arrival of `plan` the page shows, with the context for what lies inside it and witnessing expectations. */
export async function arrive(
  reading: Reading,
  plan: Edit,
  context: Context,
  choice?: Choice,
  accepts?: (member: Member) => boolean,
): Promise<Arrived> {
  const { model } = reading;
  const { target } = plan.into;
  const from = plan.remove && isStay(plan.remove) ? plan.remove : undefined;
  const arrivals = arrivalsAt(model, plan);
  const plain = arrivals.find((arrival) => plainStateOf(arrival));
  if (isCollection(model, target)) {
    const found = (await candidates(reading, target, context)).filter(
      ({ member }) => !accepts || accepts(member),
    );
    const selected = await choose(
      reading,
      context,
      target,
      found,
      from?.member,
      choice,
    );
    if (selected) {
      const { candidate } = selected;
      const { member } = candidate;
      return {
        arrival:
          plan.retain && from && sameMember(member, from.member)
            ? { kind: "current", stay: from }
            : { kind: "member", state: member.state, member },
        context: extend(model, context, candidate),
        expectations: [
          ...selected.expectations,
          ...memberExpectations(model, candidate, context.scope),
        ],
      };
    }
    const open = arrivals.find(({ kind }) => kind === "open");
    if (found.length && open) {
      return {
        arrival: open,
        context,
        expectations: [
          expectationOf(
            target,
            matchedPredicateOf(model, found[0]!.bindings[0]!, context.scope),
          ),
        ],
      };
    }
    if (found.length || !plain || choice)
      throw new NotRecognized(`No member of ${target} is recognized`);
  }
  const vertex = plain && plainStateOf(plain);
  if (!vertex) throw new Error(`${target} leads to no State`);
  const [recognized] = await matches(reading, vertex, context.scope);
  if (!recognized) throw new NotRecognized(`${vertex} is not recognized`);
  return {
    arrival: plain,
    context,
    expectations: [
      expectationOf(
        vertex,
        matchedPredicateOf(model, recognized.binding, context.scope),
      ),
    ],
  };
}
