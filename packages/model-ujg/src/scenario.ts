// Resolves a UJG Scenario from its own declarations. Exported as a normal resolver component.
// The Steps say what is experienced, in which order and under which Conditions. The Graph says how to get from one to
// the next: by the one transition that leads there. Nothing here names a transition.
// Where a Step takes place, its subject says: by the Journey that declares it, and the Touchpoint of that Journey.
import { defineUjgResolver, type ResolverAtTouchpoint } from "./binding.ts";
import {
  applyStructural,
  experiencedAt,
  presentationOf,
  staysOf,
  unresolvedOf,
  type Frame,
  type Offer,
  type Stay,
} from "./frame.ts";
import {
  assertNever,
  classifyCondition,
  conditionOf,
  enters,
  isComposite,
  memberStatesOf,
  nodeOf,
  nodesOf,
  placeOf,
  type Id,
  type Model,
  type Node,
} from "./model.ts";
import type { Intent, Resolver, Situation } from "./resolve.ts";

type Experience = Readonly<{
  id: Id;
  /** The CompositeState that is experienced. */
  subject: Id;
  /** The collection at whose current member the Conditions `atMember` have to hold. */
  collection?: Id;
  atMember: readonly Id[];
  /** The other observable Conditions. They have to hold where the subject is experienced. */
  atSubject: readonly Id[];
  /** Conditions that cannot be observed. The transition that is taken from the Step is the one that assumes them. */
  circumstances: readonly Id[];
}>;

/** The Steps of `scenario` in the order of their `previous` references. */
function orderedStepsOf(model: Model, scenario: Id): readonly Node<"Step">[] {
  nodeOf(model, scenario, "Scenario");
  const steps = nodesOf(model, "Step").filter(
    (step) => step.scenario === scenario,
  );
  const after = (previous?: Id) =>
    steps.filter((step) => step.previous === previous);
  const ordered: Node<"Step">[] = [];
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

/** The same, where a Step that refers to a Scenario is replaced by the Steps of that Scenario. */
function allStepsOf(
  model: Model,
  scenario: Id,
  within: readonly Id[] = [],
): readonly Node<"Step">[] {
  if (within.includes(scenario))
    throw new Error(`${scenario} refers to itself, directly or through others`);
  return orderedStepsOf(model, scenario).flatMap((step) => {
    if (isComposite(model, step.subject)) return [step];
    if (step.conditions?.length)
      throw new Error(
        `Unsupported: ${step.id} has Conditions, and refers to another Scenario`,
      );
    return allStepsOf(model, step.subject, [...within, scenario]);
  });
}

/** What is experienced at one Touchpoint before another one follows. */
type Part = Readonly<{
  touchpoint: Id;
  /** Where the first Step is experienced. */
  journey: Id;
  steps: readonly Node<"Step">[];
}>;

const partsOf = (model: Model, scenario: Id): readonly Part[] =>
  allStepsOf(model, scenario).reduce<readonly Part[]>((parts, step) => {
    const { touchpoint, journey } = placeOf(model, step.subject);
    const last = parts.at(-1);
    if (last?.touchpoint === touchpoint)
      return [...parts.slice(0, -1), { ...last, steps: [...last.steps, step] }];
    if (parts.some((part) => part.touchpoint === touchpoint))
      throw new Error(
        `Unsupported: ${step.id} comes back to ${touchpoint}, where the session has ended`,
      );
    return [...parts, { touchpoint, journey, steps: [step] }];
  }, []);

function experienceOf(
  model: Model,
  { id, subject, conditions = [] }: Node<"Step">,
): Experience {
  if (!isComposite(model, subject))
    throw new Error(
      `Unsupported: ${id} refers to another Scenario, but the suite selects one Journey instead of Touchpoints`,
    );
  const collections = new Set<Id>();
  const atMember: Id[] = [];
  const atSubject: Id[] = [];
  const circumstances: Id[] = [];
  for (const condition of conditions) {
    const descriptor = classifyCondition(model, condition);
    if (descriptor.kind !== "observable") {
      circumstances.push(condition);
      continue;
    }
    if (descriptor.collection === undefined) {
      atSubject.push(condition);
      continue;
    }
    collections.add(descriptor.collection);
    atMember.push(condition);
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
    atMember,
    atSubject,
    circumstances,
  };
}

/** For a Step from which no transition assumes its circumstances: then nothing vouches for them. */
function refuseUnassumed({ id, circumstances }: Experience) {
  if (circumstances.length)
    throw new Error(
      `Unsupported: ${circumstances.join(", ")} of ${id} cannot be observed, and no transition taken from it assumes it`,
    );
}

/** Whether `offer` assumes exactly the circumstances of the Step that it leaves. */
function assumes(model: Model, offer: Offer, { circumstances }: Experience) {
  const guard = conditionOf(model, offer.relationship);
  return guard === undefined
    ? !circumstances.length
    : circumstances.length === 1 && circumstances[0] === guard;
}

const isWithin = (frame: Frame, id: string, { id: outer }: Stay) =>
  presentationOf(frame, id).some((stay) => stay.id === outer);

/** Whether a member of `collection` is or contains `subject`. */
const leadsInto = (model: Model, collection: Id, subject: Id, entry: Id) =>
  memberStatesOf(model, collection).some((state) =>
    enters(model, state, subject, entry),
  );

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
    // The subject stays, and no Condition says what is intended, so something has to change at its member.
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

function stepsResolver(
  model: Model,
  steps: readonly Node<"Step">[],
  completed: string,
): Resolver {
  const experiences = steps.map((step) => experienceOf(model, step));
  refuseUnassumed(experiences.at(-1)!);
  let index = 0;
  // An intent succeeds only when the Step's subject is recognized and its Conditions hold.
  let pursued = false;

  /** The way to a Step from the one `before` it. Undefined when the first is experienced where the Journey opened. */
  const pursue = async (
    now: Situation,
    { id, subject, collection, atMember, atSubject }: Experience,
    before: Experience | undefined,
  ): Promise<Intent | undefined> => {
    const { frame } = now;
    const choice =
      collection === undefined
        ? undefined
        : { collection, conditions: atMember };
    const arrival = {
      ...(choice && { choice }),
      ...(atSubject.length && {
        expected: { subject, conditions: atSubject },
      }),
    };
    const declared = before !== undefined && before.circumstances.length > 0;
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
    if (waiting && choice && !declared)
      return { kind: "resolve", entry: waiting.id, ...arrival, choice };

    const member =
      current &&
      staysOf(frame).find(
        (stay) =>
          stay.member?.collection === collection &&
          collection !== undefined &&
          isWithin(frame, stay.id, current),
      );
    if (current && (member || !choice)) {
      const outcomes = await Promise.all([
        ...(member
          ? atMember.map((condition) => now.evaluate(condition, member.id))
          : []),
        ...atSubject.map((condition) => now.evaluate(condition, current.id)),
      ]);
      const holds = outcomes.every((outcome) => outcome === "holds");
      // Nothing is taken to get here, so a Materialisation would lose what was observed.
      if (holds && !before && outcomes.length)
        throw new Error(
          `Unsupported: the Conditions of ${id} hold where the Journey opens, and no relationship records them`,
        );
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
    const eligible = waysTo(
      model,
      now,
      subject,
      declared ? undefined : member,
    ).filter(
      (offer) =>
        from !== undefined &&
        isWithin(frame, offer.source, from) &&
        assumes(model, offer, before),
    );
    if (!eligible.length) refuseUnassumed(before);
    // What the page does not offer is no way. It is only asked when the Graph leaves a choice.
    const ways = eligible.length > 1 ? await now.offered(eligible) : eligible;
    const [way] = ways;
    if (!way || ways.length > 1)
      throw new Error(
        `Unsupported: ${ways.length} ways lead from ${before.id} to ${id}, exactly one is required${ways.length ? `: ${ways.map(({ relationship }) => relationship.id).join(", ")}` : ""}`,
      );
    return {
      kind: "take",
      ...way,
      ...arrival,
      ...(declared && { assuming: before.circumstances }),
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
      return { kind: "complete", completed };
    },
  };
}

/** Every Step of `scenario` in one session. */
export const scenarioResolver = (model: Model, scenario: Id): Resolver =>
  stepsResolver(
    model,
    orderedStepsOf(model, scenario),
    `Every Step of ${scenario} is experienced`,
  );

/** The Steps of `scenario` in one session for each Touchpoint, in their order. */
export const touchpointResolvers = (
  model: Model,
  scenario: Id,
): readonly ResolverAtTouchpoint[] =>
  partsOf(model, scenario).map(({ touchpoint, journey, steps }) => ({
    touchpoint,
    journey,
    create: () =>
      stepsResolver(
        model,
        steps,
        `Every Step of ${scenario} at ${touchpoint} is experienced`,
      ),
  }));

export default defineUjgResolver(({ model, options, select }) => {
  const { scenario, ...unknown } = options;
  const [extra] = Object.keys(unknown);
  if (extra !== undefined)
    throw new Error(`Unknown scenario resolver option ${extra}`);
  if (typeof scenario !== "string" || !scenario)
    throw new Error("scenario resolver requires a scenario option");
  switch (select.kind) {
    case "journey":
      return {
        kind: "single",
        create: () => scenarioResolver(model, scenario),
      };
    case "touchpoints":
      return {
        kind: "touchpoints",
        parts: touchpointResolvers(model, scenario),
      };
    default:
      return assertNever(select, "Unexpected selection");
  }
});
