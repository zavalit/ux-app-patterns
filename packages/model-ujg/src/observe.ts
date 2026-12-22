// All observation is local to one executor read. No listing or binding alias is persisted.
import {
  address,
  holds,
  observe,
  project,
  type Check,
  type Predicate,
  NotPortable,
} from "./observation.ts";
import type {
  Description,
  PortableQuery,
  Query,
  Ref,
  View,
} from "./executor.ts";
import {
  entryFor,
  isStay,
  presentationOf,
  sameMember,
  stayOf,
  type Direction,
  type Frame,
  type Entry,
  type Occurrence,
  type Member,
  type OccurrenceId,
  type Stay,
} from "./frame.ts";
import {
  assertNever,
  classifyCondition,
  describeVertex,
  entriesInto,
  isComposite,
  locatorOf,
  nodeOf,
  nodesOf,
  type Id,
  type Model,
  type Node,
} from "./model.ts";

import { Missing } from "./reading.ts";
export class NotRecognized extends Missing {}
type Scope = ReadonlyMap<Id, Ref>;
export type Reading = Readonly<{
  model: Model;
  view: View;
  checks?: Check[] | undefined;
}>;
const contextsOf = (model: Model, locator: Id): readonly Id[] => {
  const descriptor = locatorOf(model, locator);
  return descriptor.kind === "accessible"
    ? (descriptor.node.contextLocators ?? [])
    : [];
};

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
  if (ref !== undefined) return { kind: "ref", ref };
  const descriptor = locatorOf(model, locator);
  switch (descriptor.kind) {
    case "custom":
      return {
        kind: "custom",
        locator,
        extensions: descriptor.node.extensions,
      };
    case "accessible": {
      const { role, accessibleName, accessibleDescription } = descriptor.node;
      return {
        kind: "accessible",
        locator,
        ...(role !== undefined && { role }),
        ...(accessibleName !== undefined && {
          name: messageOf(model, accessibleName),
        }),
        ...(accessibleDescription !== undefined && {
          description: messageOf(model, accessibleDescription),
        }),
        features: Object.fromEntries(
          (descriptor.node.accessibleFeatures ?? []).map((id) => {
            const feature = nodeOf(model, id, "AccessibleFeature");
            return [
              feature.accessibleFeatureName,
              feature.accessibleFeatureValue,
            ];
          }),
        ),
        relations: (descriptor.node.accessibleRelations ?? []).map((id) => {
          const relation = nodeOf(model, id, "AccessibleRelation");
          return {
            type: relation.accessibleRelationType,
            target: queryOf(model, relation.targetLocator, scope),
          };
        }),
        within: contextsOf(model, locator).map((id) =>
          queryOf(model, id, scope),
        ),
      };
    }
    default:
      return assertNever(descriptor, "Unexpected locator");
  }
}

/** The objects that `locator` finds within `scope`; nothing when it cannot be evaluated. */
export const find = ({ model, view }: Reading, locator: Id, scope: Scope) =>
  view.find(queryOf(model, locator, scope));

type Binding = Node<"ObservationBinding">;
type Match = Readonly<{ binding: Binding; refs: readonly Ref[] }>;
export type Candidate = Readonly<{
  member: Member;
  bindings: readonly Binding[];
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

export type Context = Readonly<{
  scope: Scope;
  roots: ReadonlyMap<Id, () => Promise<readonly Ref[]>>;
}>;
export const alone: Context = { scope: new Map(), roots: new Map() };

function bindings(model: Model, graphNode: Id): readonly Binding[] {
  const surfaces = nodesOf(model, "Surface").filter(
    (surface) => surface.graphNode === graphNode,
  );
  return nodesOf(model, "ObservationBinding").filter((binding) =>
    surfaces.some((surface) => surface.id === binding.observeSurface),
  );
}

function predicateOf(model: Model, binding: Binding, scope: Scope): Predicate {
  return {
    locators: binding.locators.map((id) => queryOf(model, id, scope)),
    ...(binding.expectedMatchCount !== undefined && {
      count: binding.expectedMatchCount,
    }),
  };
}

const match = (reading: Reading, binding: Binding, scope: Scope) =>
  observe(reading.view, predicateOf(reading.model, binding, scope));

async function record(
  reading: Reading,
  subject: Id,
  predicate: Predicate,
  absent?: true,
) {
  if (!reading.checks) return;
  const check = await project(reading.view, subject, predicate, absent);
  // Positive predicates have already succeeded in the same consistent read.
  // Projection checks any bound context for uniqueness; do not observe the destination twice.
  if (absent && !(await holds(reading.view, check)))
    throw new NotPortable(
      `${subject} cannot be checked with portable locators`,
    );
  reading.checks.push(check);
}

export async function targetOf(
  reading: Reading,
  binding: Id,
  context: Context,
  ref: Ref,
): Promise<readonly PortableQuery[] | undefined> {
  if (!reading.checks) return undefined;
  const model = reading.model;
  const locators = nodeOf(model, binding, "ObservationBinding").locators;
  return address(
    reading.view,
    ref,
    locators.map((id) => queryOf(model, id, context.scope)),
  );
}

export async function aimOf(
  reading: Reading,
  affordance: Affordance,
  context: Context,
): Promise<Aim> {
  return {
    ...affordance,
    target: await targetOf(
      reading,
      affordance.binding,
      context,
      affordance.ref,
    ),
  };
}

async function recordMember(
  reading: Reading,
  candidate: Candidate,
  context: Context,
) {
  if (!reading.checks) return;
  const binding = candidate.bindings[0]!;
  const locators = await targetOf(
    reading,
    binding.id,
    context,
    candidate.member.ref,
  );
  await record(reading, candidate.member.state, {
    locators: locators!,
    count: 1,
  });
  if (binding.expectedMatchCount !== undefined)
    await record(
      reading,
      binding.id,
      predicateOf(reading.model, binding, context.scope),
    );
}

export async function recordAbsent(reading: Reading, vertex: Id) {
  if (!reading.checks) return;
  for (const binding of bindings(reading.model, vertex))
    await record(
      reading,
      vertex,
      predicateOf(reading.model, binding, alone.scope),
      true,
    );
}

export async function matches(
  reading: Reading,
  node: Id,
  scope: Scope,
): Promise<readonly Match[]> {
  const result: Match[] = [];
  const alternatives = bindings(reading.model, node);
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
    throw new Error(`Unsupported: no binding of ${node} can be evaluated`);
  return result;
}

async function memberMatches(
  reading: Reading,
  collection: Id,
  context: Context,
): Promise<Map<Ref, Candidate>> {
  const { model } = reading;
  const found = new Map<Ref, Candidate>();
  for (const state of nodeOf(model, collection, "StateCollection")
    .memberState) {
    // MVP: one Surface identifies a member; its other controls are modeled by locators.
    if (
      nodesOf(model, "Surface").filter(({ graphNode }) => graphNode === state)
        .length !== 1
    )
      throw new Error(`Unsupported: ${state} requires one member Surface`);
    for (const { binding, refs } of await matches(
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

export function extend(
  context: Context,
  candidate: Candidate,
  around?: (scope: Scope) => Promise<readonly Ref[]>,
): Context {
  const { member } = candidate;
  const scope = new Map(context.scope);
  for (const binding of candidate.bindings)
    for (const locator of binding.locators) scope.set(locator, member.ref);
  const roots = around ? () => around(scope) : async () => [member.ref];
  return {
    scope,
    roots: new Map([...context.roots, [member.collection, roots]]),
  };
}

async function assertExclusiveMember(
  reading: Reading,
  member: Member,
  scope: Scope,
): Promise<void> {
  for (const state of nodeOf(
    reading.model,
    member.collection,
    "StateCollection",
  ).memberState)
    if (
      state !== member.state &&
      (await matches(reading, state, scope)).some(({ refs }) =>
        refs.includes(member.ref),
      )
    )
      throw new Error(
        `One object represents two States of ${member.collection}`,
      );
}

export async function situationOf(
  reading: Reading,
  frame: Frame,
  id?: OccurrenceId,
): Promise<Context> {
  let context = alone;
  for (const stay of id ? presentationOf(frame, id) : []) {
    const { member } = stay;
    if (!member) continue;
    // A current member is a concrete object, not another selection from the collection.
    // Check its own bindings, without assembling or sorting a listing.
    const found = await matches(reading, member.state, context.scope);
    const matching = found.filter(({ refs }) => refs.includes(member.ref));
    await assertExclusiveMember(reading, member, context.scope);
    if (!matching.length)
      throw new NotRecognized(`The member at ${id} is no longer recognized`);
    const candidate: Candidate = {
      member,
      bindings: matching.map(({ binding }) => binding),
    };
    await recordMember(reading, candidate, context);
    // A composite's authored child States can occupy separate physical regions.
    // Their uniqueness is needed only for a scoped Condition or command.
    const parentContext = context;
    const composite = isComposite(reading.model, stay.vertex);
    context = extend(
      context,
      candidate,
      composite
        ? async (scope) => {
            const roots = [candidate.member.ref];
            if (
              (await candidates(reading, member.collection, parentContext))
                .length !== 1
            )
              return roots;
            for (const child of frame.items)
              if (
                child.parent === stay.id &&
                !child.invocation &&
                isStay(child) &&
                !child.member
              )
                for (const { refs } of await matches(
                  reading,
                  child.vertex,
                  scope,
                ))
                  roots.push(...refs);
            return roots;
          }
        : undefined,
    );
  }
  return context;
}

export async function shown(
  reading: Reading,
  stay: Stay,
  context: Context,
): Promise<boolean> {
  if (stay.member) return true;
  const found = await matches(reading, stay.vertex, context.scope);
  if (found[0]) {
    await record(
      reading,
      stay.vertex,
      predicateOf(reading.model, found[0].binding, context.scope),
    );
    return true;
  }
  return false;
}
export async function isShown(
  reading: Reading,
  frame: Frame,
  id: OccurrenceId,
): Promise<boolean> {
  try {
    return await shown(
      reading,
      stayOf(frame, id),
      await situationOf(reading, frame, id),
    );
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

export async function evaluate(
  reading: Reading,
  condition: Id,
  context: Context,
): Promise<Outcome> {
  const descriptor = classifyCondition(reading.model, condition);
  if (descriptor.kind !== "observable") return "unknown";
  const roots = await context.roots.get(descriptor.collection)?.();
  if (!roots) return "unknown";
  let outcome: Outcome = "holds";
  const predicates: Predicate[] = [];
  for (const locator of descriptor.locators) {
    const query = queryOf(reading.model, locator, context.scope);
    const refs = await reading.view.find(query);
    if (!refs) outcome = "unknown";
    else {
      const inside = await reading.view.inside(refs, roots);
      if (!inside.length) return "fails";
      if (reading.checks) {
        const relevant = [];
        for (const root of roots)
          if ((await reading.view.inside(inside, [root])).length)
            relevant.push({ kind: "ref" as const, ref: root });
        predicates.push({ locators: [query], inside: relevant });
      }
    }
  }
  if (outcome === "holds")
    for (const predicate of predicates)
      await record(reading, condition, predicate);
  return outcome;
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
) {
  const found = await candidates(reading, collection, context);
  return Promise.all(
    found.map(({ member }) => describeMember(reading, member, current)),
  );
}

export async function adjacentTarget(
  reading: Reading,
  frame: Frame,
  stay: Stay,
  member: Member,
  direction: Direction,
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
      ),
    },
  };
}

export async function choose(
  reading: Reading,
  context: Context,
  collection: Id,
  found: readonly Candidate[],
  current?: Member,
  choice?: Choice,
): Promise<Candidate | undefined> {
  if (choice?.collection !== collection)
    return (
      found.find(({ member }) => sameMember(member, current)) ??
      (found.length === 1 ? found[0] : undefined)
    );
  const eligible: { candidate: Candidate; observed: Observed }[] = [];
  for (const candidate of found) {
    const scoped = extend(context, candidate);
    const outcomes = await Promise.all(
      (choice.conditions ?? []).map((id) =>
        evaluate({ ...reading, checks: undefined }, id, scoped),
      ),
    );
    if (outcomes.every((outcome) => outcome === "holds"))
      eligible.push({
        candidate,
        observed: await describeMember(reading, candidate.member, current),
      });
  }
  const offered = eligible.map(({ observed }) => observed);
  const selected = choice.pick
    ? choice.pick(offered)
    : (offered.find((item) => item.isCurrent) ?? offered[0]);
  const chosen = eligible.find(({ observed }) => observed === selected);
  if (!chosen) throw new NotRecognized(`No member of ${collection} qualifies`);
  if (reading.checks)
    for (const id of choice.conditions ?? [])
      await evaluate(reading, id, extend(context, chosen.candidate));
  return chosen.candidate;
}

// Scope is authored in locators. A CustomLocator without a modeled context must stay inside the source member.
async function scopedRefs(
  reading: Reading,
  frame: Frame,
  source: OccurrenceId,
  context: Context,
  locators: readonly Id[],
  refs: readonly Ref[],
) {
  const member = stayOf(frame, source).member;
  return member &&
    locators.some((id) => locatorOf(reading.model, id).kind === "custom")
    ? reading.view.inside(
        refs,
        (await context.roots.get(member.collection)?.()) ?? [],
      )
    : refs;
}

export async function affordancesOf(
  reading: Reading,
  frame: Frame,
  source: OccurrenceId,
  command: Id,
  context: Context,
): Promise<readonly Affordance[]> {
  const result = new Map<Ref, Affordance>();
  for (const { binding, refs } of await matches(
    reading,
    command,
    context.scope,
  )) {
    for (const ref of await scopedRefs(
      reading,
      frame,
      source,
      context,
      binding.locators,
      refs,
    ))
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
    );
    if (selected) {
      await recordMember(reading, selected, context);
      return {
        at: {
          kind: "stay",
          ...at,
          vertex: selected.member.state,
          member: selected.member,
        },
        context: extend(context, selected),
      };
    }
    if (found.length && !current && !accepts && journeyEntry) {
      await record(
        reading,
        target,
        predicateOf(model, found[0]!.bindings[0]!, context.scope),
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
    vertex,
    predicateOf(model, recognized.binding, context.scope),
  );
  return { at: { kind: "stay", ...at, vertex }, context };
}
