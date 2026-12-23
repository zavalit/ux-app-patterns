// All observation is local to one executor read. No listing or binding alias is persisted.
import {
  address,
  holds,
  Missing,
  NotPortable,
  observe,
  project,
  type Check,
  type Description,
  type PortableQuery,
  type Predicate,
  type Query,
  type Ref,
  type View,
} from "@ux-app-patterns/execution-model";
import {
  entryFor,
  presentationOf,
  sameMember,
  stayOf,
  type Direction,
  type Entry,
  type Frame,
  type Member,
  type Occurrence,
  type OccurrenceId,
  type Stay,
} from "./frame.ts";
import {
  assertNever,
  bindingOf,
  bindingsOf,
  classifyCondition,
  describeVertex,
  entriesInto,
  locatorOf,
  memberBindingsOf,
  memberLocatorsOf,
  memberStatesOf,
  type BindingDescriptor,
  type Id,
  type Model,
} from "./model.ts";

export class NotRecognized extends Missing {}
export type Checks = Check[];
export type Reading = Readonly<{
  model: Model;
  view: View;
}>;

type Bound =
  | Readonly<{ kind: "matched"; ref: Ref; hints: readonly Query[] }>
  | Readonly<{ kind: "unmatched" }>;
type Scope = ReadonlyMap<Id, Bound>;
export type Context = Readonly<{
  scope: Scope;
  collections: ReadonlySet<Id>;
}>;
export const alone: Context = { scope: new Map(), collections: new Set() };

// --- 1. Query & Predicate Compilation (Model + Scope -> Query / Predicate) ---

function compileQuery(
  model: Model,
  locator: Id,
  scope: Scope,
): Query | "unmatched" {
  const bound = scope.get(locator);
  if (bound)
    return bound.kind === "matched"
      ? { kind: "ref", ref: bound.ref, hints: bound.hints }
      : "unmatched";
  const descriptor = locatorOf(model, locator);
  const within: Query[] = [];
  for (const id of descriptor.within) {
    const compiled = compileQuery(model, id, scope);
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
      const relations: { type: string; target: Query }[] = [];
      for (const { type, target } of descriptor.relations) {
        const compiled = compileQuery(model, target, scope);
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

function unboundQueryOf(model: Model, locator: Id): Query {
  const compiled = compileQuery(model, locator, alone.scope);
  if (compiled === "unmatched")
    throw new Error(`Unexpected unmatched unbound locator ${locator}`);
  return compiled;
}

function compilePredicate(
  model: Model,
  locators: readonly Id[],
  scope: Scope,
  count?: number,
): Predicate | "unmatched" {
  const queries: Query[] = [];
  for (const id of locators) {
    const compiled = compileQuery(model, id, scope);
    if (compiled === "unmatched") return "unmatched";
    queries.push(compiled);
  }
  return {
    locators: queries,
    ...(count !== undefined && { count }),
  };
}

/** The objects that `locator` finds; nothing when it cannot be evaluated. */
export const find = ({ model, view }: Reading, locator: Id) =>
  view.find(unboundQueryOf(model, locator));

// --- 2. Frame-Agnostic View Observation (View + Context -> Matches / Outcomes) ---

type Match = Readonly<{ binding: BindingDescriptor; refs: readonly Ref[] }>;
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
export type Affordance = Description & Readonly<{ binding: Id; ref: Ref }>;
export type Aim = Description &
  Readonly<{ ref: Ref; target?: readonly PortableQuery[] | undefined }>;
export type Outcome = "holds" | "fails" | "unknown";

async function match(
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
  if (compiled === "unmatched") return { kind: "unmatched" as const };
  return observe(reading.view, compiled);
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
    const outcome = await match(reading, binding, scope);
    switch (outcome.kind) {
      case "unknown":
        break;
      case "unmatched":
        supported = true;
        break;
      case "matched":
        supported = true;
        result.push({ binding, refs: outcome.refs });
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

async function memberMatches(
  reading: Reading,
  collection: Id,
  context: Context,
): Promise<Map<Ref, Candidate>> {
  const { model } = reading;
  const found = new Map<Ref, Candidate>();
  for (const state of memberStatesOf(model, collection)) {
    for (const { binding, refs } of await memberStateMatches(
      reading,
      state,
      context.scope,
    )) {
      for (const ref of refs) {
        const previous = found.get(ref);
        if (previous && previous.member.state !== state)
          throw new Error(`One object represents two States of ${collection}`);
        found.set(ref, {
          member: { collection, state, ref },
          bindings: [...(previous?.bindings ?? []), binding],
        });
      }
    }
  }
  return found;
}

export async function candidates(
  reading: Reading,
  collection: Id,
  context: Context,
): Promise<readonly Candidate[]> {
  const found = await memberMatches(reading, collection, context);
  return (await reading.view.arrange([...found.keys()])).map((ref) =>
    found.get(ref)!,
  );
}

async function hasRecognizedMember(
  reading: Reading,
  collection: Id,
  context: Context,
): Promise<boolean> {
  return (await memberMatches(reading, collection, context)).size > 0;
}

async function assertExclusiveMember(
  reading: Reading,
  member: Member,
  scope: Scope,
): Promise<void> {
  for (const state of memberStatesOf(reading.model, member.collection))
    if (
      state !== member.state &&
      (await memberStateMatches(reading, state, scope)).some(({ refs }) =>
        refs.includes(member.ref),
      )
    )
      throw new Error(
        `One object represents two States of ${member.collection}`,
      );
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
    for (const locator of binding.locators) {
      const hint = compileQuery(model, locator, context.scope);
      scope.set(locator, {
        kind: "matched",
        ref: member.ref,
        hints: hint === "unmatched" ? [] : [hint],
      });
    }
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
    descriptor.collections.some(
      (collection) => !context.collections.has(collection),
    )
  )
    return { kind: "unknown" };
  let unknown = false;
  const predicates: Predicate[] = [];
  for (const locator of descriptor.locators) {
    const query = compileQuery(reading.model, locator, context.scope);
    if (query === "unmatched") return { kind: "fails" };
    const refs = await reading.view.find(query);
    if (!refs) unknown = true;
    else if (!refs.length) return { kind: "fails" };
    else predicates.push({ locators: [query] });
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
  return {
    ...(await reading.view.describe(member.ref)),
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

// --- 3. Portable Check Projection & Frame-Situated Recognition ---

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
    throw new Error(`Cannot project an unmatched binding ${binding.id}`);
  return compiled;
}

async function record(
  reading: Reading,
  checks: Checks | undefined,
  subject: Id,
  predicate: Predicate,
  absent?: true,
) {
  if (!checks) return;
  const check = await project(reading.view, subject, predicate, absent);
  // Positive predicates have already succeeded in the same consistent read.
  // Projection checks any bound context for uniqueness; do not observe the destination twice.
  if (absent && !(await holds(reading.view, check)))
    throw new NotPortable(
      `${subject} cannot be checked with portable locators`,
    );
  checks.push(check);
}

export async function targetOf(
  reading: Reading,
  binding: Id,
  context: Context,
  ref: Ref,
  materialising = false,
): Promise<readonly PortableQuery[] | undefined> {
  if (!materialising) return undefined;
  const { model } = reading;
  const { locators } = bindingOf(model, binding);
  const hints: Query[] = [];
  for (const id of locators) {
    const compiled = compileQuery(model, id, context.scope);
    if (compiled !== "unmatched") hints.push(compiled);
  }
  return address(reading.view, ref, hints);
}

export async function aimOf(
  reading: Reading,
  affordance: Affordance,
  context: Context,
  materialising = false,
): Promise<Aim> {
  return {
    ...affordance,
    target: await targetOf(
      reading,
      affordance.binding,
      context,
      affordance.ref,
      materialising,
    ),
  };
}

async function recordMember(
  reading: Reading,
  checks: Checks | undefined,
  candidate: Candidate,
  context: Context,
) {
  if (!checks) return;
  const binding = candidate.bindings[0]!;
  const locators = await targetOf(
    reading,
    binding.id,
    context,
    candidate.member.ref,
    true,
  );
  await record(reading, checks, candidate.member.state, {
    locators: locators!,
    count: 1,
  });
  if (binding.expectedMatchCount !== undefined)
    await record(
      reading,
      checks,
      binding.id,
      matchedPredicateOf(reading.model, binding, context.scope),
    );
}

export async function recordAbsent(
  reading: Reading,
  checks: Checks | undefined,
  vertex: Id,
) {
  if (!checks) return;
  for (const binding of bindingsOf(reading.model, vertex))
    await record(
      reading,
      checks,
      vertex,
      matchedPredicateOf(reading.model, binding, alone.scope),
      true,
    );
}

export async function evaluateAndRecord(
  reading: Reading,
  checks: Checks | undefined,
  condition: Id,
  context: Context,
): Promise<Outcome> {
  const result = await evaluateCondition(reading, condition, context);
  if (result.kind === "holds" && checks)
    for (const predicate of result.predicates)
      await record(reading, checks, condition, predicate);
  return result.kind;
}

export async function choose(
  reading: Reading,
  context: Context,
  collection: Id,
  found: readonly Candidate[],
  current?: Member,
  choice?: Choice,
  checks?: Checks,
): Promise<Candidate | undefined> {
  if (choice?.collection !== collection)
    return (
      found.find(({ member }) => sameMember(member, current)) ??
      (found.length === 1 ? found[0] : undefined)
    );
  const eligible: {
    candidate: Candidate;
    observed: Observed;
    evidence: readonly Readonly<{
      condition: Id;
      predicates: readonly Predicate[];
    }>[];
  }[] = [];
  for (const candidate of found) {
    const scoped = extend(reading.model, context, candidate);
    const evaluations = await Promise.all(
      (choice.conditions ?? []).map(async (id) => ({
        condition: id,
        result: await evaluateCondition(reading, id, scoped),
      })),
    );
    if (evaluations.every(({ result }) => result.kind === "holds"))
      eligible.push({
        candidate,
        observed: await describeMember(reading, candidate.member, current),
        evidence: evaluations.map(({ condition, result }) => ({
          condition,
          predicates: result.kind === "holds" ? result.predicates : [],
        })),
      });
  }
  const offered = eligible.map(({ observed }) => observed);
  const selected = choice.pick
    ? choice.pick(offered)
    : (offered.find((item) => item.isCurrent) ?? offered[0]);
  const chosen = eligible.find(({ observed }) => observed === selected);
  if (!chosen) throw new NotRecognized(`No member of ${collection} qualifies`);
  if (checks)
    for (const { condition, predicates } of chosen.evidence)
      for (const predicate of predicates)
        await record(reading, checks, condition, predicate);
  return chosen.candidate;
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

// An open child entry is selected by recognition, not entry order or the input modality.
export async function selectEntry(
  reading: Reading,
  journey: Id,
  explicit: Id | undefined,
  context: Context,
): Promise<Entry> {
  const { model } = reading;
  const entries = entriesInto(model, journey, explicit).map((id) =>
    entryFor(model, journey, id),
  );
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
  checks?: Checks,
): Promise<Context> {
  let context = alone;
  for (const stay of id ? presentationOf(frame, id) : []) {
    const { member } = stay;
    if (!member) continue;
    // A current member is a concrete object, not another selection from the collection.
    // Check its own bindings, without assembling or sorting a listing.
    const found = await memberStateMatches(
      reading,
      member.state,
      context.scope,
    );
    const matching = found.filter(({ refs }) => refs.includes(member.ref));
    await assertExclusiveMember(reading, member, context.scope);
    if (!matching.length)
      throw new NotRecognized(`The member at ${id} is no longer recognized`);
    const candidate: Candidate = {
      member,
      bindings: matching.map(({ binding }) => binding),
    };
    await recordMember(reading, checks, candidate, context);
    context = extend(reading.model, context, candidate);
  }
  return context;
}

export async function verifyStay(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId,
  checks?: Checks,
  label = id,
): Promise<Context> {
  const context = await situationOf(reading, frame, id, checks);
  const stay = stayOf(frame, id);
  if (stay.member) return context;
  const [recognized] = await matches(reading, stay.vertex, context.scope);
  if (!recognized) throw new NotRecognized(`${label} is not shown`);
  await record(
    reading,
    checks,
    stay.vertex,
    matchedPredicateOf(reading.model, recognized.binding, context.scope),
  );
  return context;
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
  const { scope } = await situationOf(reading, frame, id);
  const found = await matches(reading, stayOf(frame, id).vertex, scope);
  if (!found.length) throw new NotRecognized(`${id} is not shown`);
  return Promise.all(
    found.flatMap(({ binding, refs }) =>
      refs.map(async (ref) => ({
        binding: binding.id,
        ...(await reading.view.describe(ref)),
      })),
    ),
  );
}

export async function adjacentTarget(
  reading: Reading,
  frame: Frame,
  stay: Stay,
  member: Member,
  direction: Direction,
  materialising = false,
): Promise<Readonly<{ member: Member; aim: Aim }>> {
  const parentContext = await situationOf(
    reading,
    frame,
    stay.invocation ? undefined : stay.parent,
  );
  const members = await candidates(reading, member.collection, parentContext);
  const index = members.findIndex((item) => sameMember(item.member, member));
  const target = members[index + (direction === "forward" ? 1 : -1)];
  if (index < 0 || !target)
    throw new NotRecognized("There is no adjacent member");
  return {
    member: target.member,
    aim: {
      ref: target.member.ref,
      ...(await reading.view.describe(target.member.ref)),
      target: await targetOf(
        reading,
        target.bindings[0]!.id,
        parentContext,
        target.member.ref,
        materialising,
      ),
    },
  };
}

export async function affordancesOf(
  reading: Reading,
  command: Id,
  context: Context,
): Promise<readonly Affordance[]> {
  const result = new Map<Ref, Affordance>();
  for (const { binding, refs } of await matches(
    reading,
    command,
    context.scope,
  )) {
    for (const ref of refs)
      result.set(ref, {
        ref,
        binding: binding.id,
        ...(await reading.view.describe(ref)),
      });
  }
  return [...result.values()];
}

// Recognize just this entry, using the same scoped locators as member selection everywhere else.
export async function arrive(
  reading: Reading,
  entry: Entry,
  context: Context,
  fresh: () => OccurrenceId,
  choice?: Choice,
  current?: Member,
  accepts?: (member: Member) => boolean,
  checks?: Checks,
): Promise<{ at: Occurrence; context: Context }> {
  const { model } = reading;
  const { target, entry: journeyEntry, ...location } = entry;
  const at = { ...location, id: fresh(), slot: entry.slot ?? fresh() };
  let vertex = target;
  const descriptor = describeVertex(model, target);
  if (descriptor.kind === "collection") {
    const found = (await candidates(reading, target, context)).filter(
      ({ member }) => !accepts || accepts(member),
    );
    const selected = await choose(
      reading,
      context,
      target,
      found,
      current,
      choice,
      checks,
    );
    if (selected) {
      await recordMember(reading, checks, selected, context);
      return {
        at: {
          kind: "stay",
          ...at,
          vertex: selected.member.state,
          member: selected.member,
        },
        context: extend(model, context, selected),
      };
    }
    if (found.length && !current && !accepts && journeyEntry) {
      await record(
        reading,
        checks,
        target,
        matchedPredicateOf(model, found[0]!.bindings[0]!, context.scope),
      );
      return {
        at: {
          kind: "unresolved",
          ...at,
          entry: journeyEntry,
          collection: target,
        },
        context,
      };
    }
    if (found.length || accepts || !descriptor.emptyState)
      throw new NotRecognized(
        `${target} does not show a unique permitted destination`,
      );
    vertex = descriptor.emptyState;
  }
  const [recognized] = await matches(reading, vertex, context.scope);
  if (!recognized) throw new NotRecognized(`${vertex} is not recognized`);
  await record(
    reading,
    checks,
    vertex,
    matchedPredicateOf(model, recognized.binding, context.scope),
  );
  return { at: { kind: "stay", ...at, vertex }, context };
}
