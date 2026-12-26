// Resolves a UJG Scenario from its own declarations. Exported as a normal ResolverPlugin.
// The Steps say what is experienced, in which order and under which Conditions. The Graph says how to get from one to
// the next: by the one transition that leads there. Nothing here names a transition.
import type { ResolverPlugin } from "@ux-app-patterns/execution-model";
import { defineUjgResolverPlugin } from "./binding.ts";
import {
  applyStructural,
  isSuspended,
  presentationOf,
  staysOf,
  unresolvedOf,
  type Frame,
  type Offer,
  type Stay,
} from "./frame.ts";
import {
  classifyCondition,
  conditionOf,
  describeVertex,
  enters,
  isComposite,
  nodeOf,
  nodesOf,
  type Id,
  type Model,
} from "./model.ts";
import type { Intent, Resolver, Situation } from "./resolve.ts";

type Experience = Readonly<{
  id: Id;
  /** The CompositeState that is experienced. */
  subject: Id;
  /** The collection at whose current member the observable Conditions have to hold. */
  collection?: Id;
  observable: readonly Id[];
  /** Conditions that cannot be observed. They make the transition that they guard eligible, which then assumes them. */
  circumstances: readonly Id[];
}>;

/** The Steps of `scenario` in the order of their `previous` references. */
function orderedStepsOf(model: Model, scenario: Id) {
  nodeOf(model, scenario, "Scenario");
  const steps = nodesOf(model, "Step").filter(
    (step) => step.scenario === scenario,
  );
  const after = (previous?: Id) =>
    steps.filter((step) => step.previous === previous);
  const ordered: typeof steps = [];
  for (
    let next = after();
    next.length && ordered.length < steps.length;
    next = after(next[0]!.id)
  ) {
    if (next.length > 1)
      throw new Error(
        `${scenario} has no single order: ${next.map(({ id }) => id).join(", ")}`,
      );
    ordered.push(next[0]!);
  }
  if (!ordered.length || ordered.length !== steps.length)
    throw new Error(
      `${scenario} has ${steps.length} Steps, and ${ordered.length} of them form its sequence`,
    );
  return ordered;
}

function experienceOf(
  model: Model,
  { id, subject, conditions = [] }: ReturnType<typeof orderedStepsOf>[number],
): Experience {
  if (!isComposite(model, subject))
    throw new Error(`Unsupported: ${id} refers to another Scenario`);
  const collections = new Set<Id>();
  const observable: Id[] = [];
  const circumstances: Id[] = [];
  for (const condition of conditions) {
    const descriptor = classifyCondition(model, condition);
    if (descriptor.kind !== "observable") {
      circumstances.push(condition);
      continue;
    }
    if (descriptor.collection === undefined)
      throw new Error(
        `Unsupported: ${condition} of ${id} does not scope to one collection`,
      );
    collections.add(descriptor.collection);
    observable.push(condition);
  }
  if (collections.size > 1)
    throw new Error(
      `Unsupported: the Conditions of ${id} do not concern one collection`,
    );
  const [collection] = collections;
  return {
    id,
    subject,
    ...(collection !== undefined && { collection }),
    observable,
    circumstances,
  };
}

/** What cannot be observed has to be assumed by the transition that is taken from the Step; otherwise nothing vouches for it. */
function requireAssumed({ id, circumstances }: Experience, guard?: Id) {
  for (const condition of circumstances)
    if (condition !== guard)
      throw new Error(
        `Unsupported: ${condition} of ${id} cannot be observed, and no transition taken from it assumes it`,
      );
}

/** Where `subject` is experienced. While an invocation suspends it, it is not. */
const experiencedAt = (frame: Frame, subject: Id): Stay | undefined =>
  staysOf(frame).find(
    (stay) => stay.vertex === subject && !isSuspended(frame, stay),
  );

const isWithin = (frame: Frame, id: string, { id: outer }: Stay) =>
  presentationOf(frame, id).some((stay) => stay.id === outer);

/** Whether a member of `collection`, or its empty State, is or contains `subject`. */
function leadsInto(model: Model, collection: Id, subject: Id, entry: Id) {
  const vertex = describeVertex(model, collection);
  if (vertex.kind !== "collection") return false;
  const { memberStates, emptyState } = vertex;
  return [...memberStates, ...(emptyState ? [emptyState] : [])].some((state) =>
    enters(model, state, subject, entry),
  );
}

/** The offers that lead to the experience in one movement, by the Graph alone. */
function waysTo(
  model: Model,
  { frame, permitted }: Situation,
  subject: Id,
  member: Stay | undefined,
): readonly Offer[] {
  return permitted.filter((offer) => {
    const applied = applyStructural(model, frame, offer);
    if (applied.kind === "inapplicable") return false;
    // The subject stays, so something has to change at the member that it is experienced at.
    if (member)
      return (
        offer.source === member.id &&
        applied.route.kind === "enter" &&
        applied.route.membership === "same"
      );
    return applied.frames.some(
      (next) =>
        experiencedAt(next, subject) ||
        unresolvedOf(next).some(({ collection, entry }) =>
          leadsInto(model, collection, subject, entry),
        ),
    );
  });
}

export function scenarioResolver(model: Model, scenario: Id): Resolver {
  const experiences = orderedStepsOf(model, scenario).map((step) =>
    experienceOf(model, step),
  );
  requireAssumed(experiences.at(-1)!);
  let index = 0;
  // An intent succeeds only when the Step's subject is recognized and its Conditions hold.
  let pursued = false;

  /** The way to a Step from the one `before` it. Undefined when the first is experienced where the Journey opened. */
  const pursue = async (
    now: Situation,
    { id, subject, collection, observable }: Experience,
    before: Experience | undefined,
  ): Promise<Intent | undefined> => {
    const { frame } = now;
    const choice =
      collection === undefined
        ? undefined
        : { collection, conditions: observable };
    const current = experiencedAt(frame, subject);
    const waiting =
      current &&
      now.unresolved.find(
        (item) =>
          item.collection === collection &&
          !item.invocation &&
          item.parent !== undefined &&
          isWithin(frame, item.parent, current),
      );
    if (waiting && choice) {
      if (before) requireAssumed(before);
      return { kind: "resolve", entry: waiting.id, choice };
    }

    const member =
      current &&
      staysOf(frame).find(
        (stay) =>
          stay.member?.collection === collection &&
          collection !== undefined &&
          isWithin(frame, stay.id, current),
      );
    if (current && (member || !choice)) {
      const outcomes = member
        ? await Promise.all(
            observable.map((condition) => now.evaluate(condition, member.id)),
          )
        : [];
      const holds = outcomes.every((outcome) => outcome === "holds");
      if (holds && !before) return undefined;
      if (holds)
        throw new Error(
          `Unsupported: ${id} already holds where ${before!.id} is experienced, so nothing tells them apart`,
        );
    }
    if (!before)
      throw new Error(
        `Unsupported: ${id} is not experienced where the Journey opens, and the Scenario does not say how to get there`,
      );

    const from = experiencedAt(frame, before.subject);
    const eligible = waysTo(model, now, subject, member).filter((offer) => {
      const guard = conditionOf(model, offer.relationship);
      return (
        from !== undefined &&
        isWithin(frame, offer.source, from) &&
        (guard === undefined || before.circumstances.includes(guard))
      );
    });
    // What the page does not offer is no way. It is only asked when the Graph leaves a choice.
    const ways = eligible.length > 1 ? await now.offered(eligible) : eligible;
    const [way] = ways;
    if (!way || ways.length > 1)
      throw new Error(
        `Unsupported: ${ways.length} ways lead from ${before.id} to ${id}, exactly one is required${ways.length ? `: ${ways.map(({ relationship }) => relationship.id).join(", ")}` : ""}`,
      );
    const guard = conditionOf(model, way.relationship);
    requireAssumed(before, guard);
    return {
      kind: "take",
      ...way,
      ...(choice && { choice }),
      ...(guard !== undefined && { assuming: [guard] }),
    };
  };

  return {
    async select(now) {
      if (pursued) index++;
      pursued = false;
      for (; index < experiences.length; index++) {
        const intent = await pursue(
          now,
          experiences[index]!,
          experiences[index - 1],
        );
        if (!intent) continue;
        pursued = true;
        return intent;
      }
      return {
        kind: "complete",
        completed: `Every Step of ${scenario} is experienced`,
      };
    },
  };
}

export const scenarioResolverPlugin: ResolverPlugin<Model> =
  defineUjgResolverPlugin((model, options) => {
    const { scenario, ...unknown } = options;
    const [extra] = Object.keys(unknown);
    if (extra !== undefined)
      throw new Error(`Unknown scenario resolver option ${extra}`);
    if (typeof scenario !== "string" || !scenario)
      throw new Error("scenario resolver requires a scenario option");
    return scenarioResolver(model, scenario);
  });

export default scenarioResolverPlugin;
