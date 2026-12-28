// Recognition constructs the affected occurrence subtree directly. Zero modality or platform knowledge.
import {
  awaitRead,
  during,
  holdsAll,
  Missing,
  type CanonicalFailure,
  type ContinuationGate,
  type Expectation,
  type InteractionIntent,
  type InteractionStrategy,
  type InteractionTarget,
  type PerformedAction,
  type PhysicalStep,
  type RelationshipMaterialisation,
  type Session,
  type View,
} from "@ux-app-patterns/execution-model";
import {
  childEntriesOf,
  empty,
  entryFor,
  experiencedAt,
  isStay,
  occupy,
  occurrenceOf,
  permittedIn,
  resolutionOf,
  route,
  sameMember,
  splice,
  stayOf,
  staysOf,
  subtree,
  type Entry,
  type Frame,
  type Member,
  type MemberConstraint,
  type Occurrence,
  type OccurrenceId,
  type Offer,
  type Route,
  type Stay,
} from "./frame.ts";
import {
  assertNever,
  conditionOf,
  effectOf,
  enters,
  hasApplicationExit,
  isCollection,
  isObservableCondition,
  triggerOf,
  type Id,
  type Model,
  type Relationship,
} from "./model.ts";
import {
  adjacentTarget,
  affordancesOf,
  alone,
  arrive,
  evaluateAndRecord,
  isShown,
  NotRecognized,
  recordAbsent,
  selectEntry,
  situationOf,
  verifyStay,
  type Affordance,
  type Choice,
  type Context,
  type Expectations,
  type Outcome,
  type Reading,
} from "./observe.ts";

// An environment verifies a declared effect, independently of Graph recognition.
export type EffectContext = Readonly<{
  frame: Frame;
  at: Occurrence;
  evaluate(condition: Id, stay?: OccurrenceId): Promise<Outcome>;
}>;
export type EffectVerifier = (effect: EffectContext) => Promise<Outcome>;

export type Experience = Readonly<{
  model: Model;
  session: Session;
  strategy?: InteractionStrategy;
  /** What the client enters, by transition. */
  inputs?: ReadonlyMap<Id, string>;
  effects?: Readonly<Record<Id, EffectVerifier>>;
  continuation?: ContinuationGate;
  materialising?: true;
}>;

/** Conditions that have to hold on arrival where `subject` is experienced. */
export type Expected = Readonly<{ subject: Id; conditions: readonly Id[] }>;

export type Take = Offer &
  Readonly<{
    kind: "take";
    through?: (affordances: readonly Affordance[]) => Affordance | undefined;
    value?: string;
    choice?: Choice;
    expected?: Expected;
    assuming?: readonly Id[];
  }>;

export type Resolve = Readonly<{
  kind: "resolve";
  entry: OccurrenceId;
  choice: Choice;
  expected?: Expected;
}>;

export type Named = Readonly<{
  kind: "stay";
  id: OccurrenceId;
  vertex: Id;
  name?: string;
}>;

export type UnresolvedDestination = Readonly<{
  kind: "unresolved";
  unresolved: Id;
}>;

export type Destination = Named | UnresolvedDestination;

type ConditionRecord = Readonly<{ id: Id; standing: "observed" | "assumed" }>;

/** Pure Graph lifecycle fact emitted when an invoked Journey exits and resumes its caller. */
export type InvocationReturn = Readonly<{
  invocation: Id;
  source: OccurrenceId;
  exit: Id;
  invokingStepIndex: number;
  sourceCurrent: boolean;
}>;

export type Step = Readonly<{
  stepIndex: number;
  materialisation?: RelationshipMaterialisation;
  source?: Named;
  took: Id;
  direction?: Offer["direction"];
  conditions: readonly ConditionRecord[];
  effect?: Readonly<{ id: Id; standing: "verified" | "unverified" }>;
  interaction?: Readonly<{
    inputMode: Id;
    performed: readonly PerformedAction[];
  }>;
  canonicalFailure?: CanonicalFailure;
  outcome: "entered" | "retained" | "resumed";
  destination: Destination;
  entered: readonly Named[];
  invocationReturn?: InvocationReturn;
}>;

export type Realized = Readonly<{
  successor: Frame;
  step: Step;
  progression?: unknown;
}>;

export class Refused extends Error {
  override name = "Refused";
}

export class Unrealized extends Error {
  override name = "Unrealized";
  readonly performed: readonly PerformedAction[];
  constructor(
    relationship: Id,
    performed: readonly PerformedAction[],
    cause: unknown,
  ) {
    super(
      `${relationship} was not realized: ${cause instanceof Error ? cause.message : cause}`,
      { cause },
    );
    this.performed = performed;
  }
}

function projected<T>(
  experience: Experience,
  work: (
    reading: Reading,
    expectations: Expectations | undefined,
  ) => Promise<T>,
) {
  return async (view: View) => {
    const expectations: Expectations | undefined = experience.materialising
      ? []
      : undefined;
    const value = await work({ model: experience.model, view }, expectations);
    return { value, expectations };
  };
}

async function recognizedView<T>(
  session: Session,
  what: string,
  work: (view: View) => Promise<T>,
): Promise<T> {
  try {
    return await awaitRead(session, work);
  } catch (error) {
    if (error instanceof Missing)
      throw new Refused(`${what} was not recognized: ${error.message}`);
    throw error;
  }
}

export async function recognized<T>(
  experience: Experience,
  what: string,
  work: (reading: Reading) => Promise<T>,
): Promise<T> {
  return recognizedView(experience.session, what, (view) =>
    work({ model: experience.model, view }),
  );
}

type Reached = Readonly<{
  successor: Frame;
  at: Occurrence;
  outcome: Step["outcome"];
  invocationReturn?: InvocationReturn;
}>;

async function descendants(
  reading: Reading,
  at: Occurrence,
  via: Entry,
  context: Context,
  fresh: () => OccurrenceId,
  choice?: Choice,
  expectations?: Expectations,
): Promise<readonly Occurrence[]> {
  const { model } = reading;
  const children: Entry[] = [];
  for (const child of childEntriesOf(model, at, via.entry))
    children.push(await selectEntry(reading, child, context));
  const selected =
    choice &&
    children.filter((child) =>
      enters(model, child.target, choice.collection, child.entry),
    );
  if (selected && selected.length !== 1)
    throw new NotRecognized(
      "The requested collection is not entered exactly once",
    );
  const items: Occurrence[] = [at];
  for (const child of children) {
    const wanted = selected && selected[0] === child ? choice : undefined;
    const arrived = await arrive(
      reading,
      { kind: "enter", into: child },
      context,
      wanted,
      undefined,
      expectations,
    );
    items.push(
      ...(await descendants(
        reading,
        occupy(child, arrived.arrival, fresh),
        child,
        arrived.context,
        fresh,
        wanted?.collection === child.target ? undefined : wanted,
        expectations,
      )),
    );
  }
  return items;
}

function acceptsFor(
  membership: MemberConstraint | undefined,
  current: Member | undefined,
  expected: Member | undefined,
): ((candidate: Member) => boolean) | undefined {
  if (expected) return (candidate) => sameMember(candidate, expected);
  switch (membership) {
    case "same":
      return current
        ? (candidate) => sameMember(candidate, current)
        : undefined;
    case "different":
      return current
        ? (candidate) => !sameMember(candidate, current)
        : undefined;
    case "adjacent":
    case undefined:
      return undefined;
    default:
      return assertNever(membership, "Unexpected member constraint");
  }
}

async function requireAll(
  reading: Reading,
  context: Context,
  conditions: readonly Id[],
  expectations?: Expectations,
) {
  for (const condition of conditions)
    if (
      (await evaluateAndRecord(reading, expectations, condition, context)) !==
      "holds"
    )
      throw new NotRecognized(`${condition} does not hold`);
}

async function requireExpected(
  reading: Reading,
  frame: Frame,
  { subject, conditions }: Expected,
  expectations?: Expectations,
) {
  const stay = experiencedAt(frame, subject);
  if (!stay) throw new NotRecognized(`${subject} is not experienced`);
  const context = await situationOf(reading, frame, stay.id);
  await requireAll(reading, context, conditions, expectations);
}

/** What is resumed was not chosen again, so the Conditions have to hold at the member that is still current. */
async function holdAt(
  reading: Reading,
  frame: Frame,
  { collection, conditions = [] }: Choice,
  expectations?: Expectations,
) {
  const member = staysOf(frame).find(
    (stay) => stay.member?.collection === collection,
  );
  if (!member) throw new NotRecognized(`No member of ${collection} is current`);
  const context = await situationOf(reading, frame, member.id, expectations);
  await requireAll(reading, context, conditions, expectations);
}

async function establish(
  reading: Reading,
  frame: Frame,
  plan: Route,
  choice?: Choice,
  expectedMember?: Member,
  expectations?: Expectations,
): Promise<Reached> {
  switch (plan.kind) {
    case "resume": {
      const successor = splice(frame, plan.remove, [], frame.next);
      await verifyStay(
        reading,
        successor,
        plan.resume.id,
        expectations,
        "The resumed State",
      );
      if (choice) await holdAt(reading, successor, choice, expectations);
      const sourceCurrent = successor.items.some(
        (item) => item.id === plan.resume.id,
      );
      return {
        successor,
        at: plan.resume,
        outcome: "resumed",
        ...(plan.invokedBy && {
          invocationReturn: {
            invocation: plan.invokedBy.invocation,
            source: plan.invokedBy.source,
            exit: plan.exit,
            invokingStepIndex: plan.invokedBy.stepIndex,
            sourceCurrent,
          },
        }),
      };
    }
    case "enter": {
      const { into, remove } = plan;
      const current = remove && isStay(remove) ? remove : undefined;
      const context = into.invocation
        ? alone
        : await situationOf(reading, frame, into.parent, expectations);
      const { arrival, context: inside } = await arrive(
        reading,
        plan,
        context,
        choice,
        acceptsFor(plan.membership, current?.member, expectedMember),
        expectations,
      );
      const childChoice =
        choice?.collection === into.target ? undefined : choice;
      if (arrival.kind === "current") {
        if (childChoice)
          throw new NotRecognized("The requested collection was not entered");
        return { successor: frame, at: arrival.stay, outcome: "retained" };
      }
      let next = frame.next;
      const fresh = () => `o${next++}`;
      const at = occupy(into, arrival, fresh);
      const added = await descendants(
        reading,
        at,
        into,
        inside,
        fresh,
        childChoice,
        expectations,
      );
      return {
        successor: splice(frame, remove, added, next),
        at,
        outcome: "entered",
      };
    }
    default:
      return assertNever(plan, "Unexpected route");
  }
}

export async function open(
  experience: Experience,
  journey: Id,
  record?: (expectations: readonly Expectation[]) => void,
): Promise<Frame> {
  const plan: Route = {
    kind: "enter",
    into: entryFor(experience.model, journey),
  };
  const reached = await recognizedView(
    experience.session,
    journey,
    projected(experience, (reading, expectations) =>
      establish(reading, empty, plan, undefined, undefined, expectations),
    ),
  );
  if (reached.expectations) record?.(reached.expectations);
  return reached.value.successor;
}

async function namedStay(view: View, stay: Stay): Promise<Named> {
  const { id, vertex, member } = stay;
  if (!member) return { kind: "stay", id, vertex };
  const matched = await view.match({ locators: [member.locator] });
  const name =
    matched.kind === "matched" && matched.items[0]?.name !== undefined
      ? matched.items[0].name
      : member.name;
  return { kind: "stay", id, vertex, ...(name !== undefined ? { name } : {}) };
}

async function destinationOf(
  view: View,
  occurrence: Occurrence,
): Promise<Destination> {
  switch (occurrence.kind) {
    case "unresolved":
      return { kind: "unresolved", unresolved: occurrence.collection };
    case "stay":
      return namedStay(view, occurrence);
    default:
      return assertNever(occurrence, "Unexpected occurrence");
  }
}

const destinationId = (destination: Destination): Id =>
  destination.kind === "stay" ? destination.vertex : destination.unresolved;

async function resultOf(reading: Reading, before: Frame, reached: Reached) {
  const ids = new Set(before.items.map(({ id }) => id));
  const entered: Named[] = [];
  for (const item of reached.successor.items) {
    if (isStay(item) && !ids.has(item.id))
      entered.push(await namedStay(reading.view, item));
  }
  return {
    outcome: reached.outcome,
    entered,
    destination: await destinationOf(reading.view, reached.at),
    ...(reached.invocationReturn && {
      invocationReturn: reached.invocationReturn,
    }),
  };
}

const observedConditions = ({
  choice,
  expected,
}: Pick<Take, "choice" | "expected">): readonly ConditionRecord[] =>
  [...(choice?.conditions ?? []), ...(expected?.conditions ?? [])].map(
    (id) => ({ id, standing: "observed" }),
  );

function evaluateGuard(
  model: Model,
  edge: Relationship,
  assuming?: readonly Id[],
): readonly ConditionRecord[] {
  const guard = conditionOf(model, edge);
  if (!guard) return [];
  if (!assuming?.includes(guard))
    throw new Refused(`${guard} cannot be observed and was not assumed`);
  return [{ id: guard, standing: "assumed" }];
}

/** The value that `intent` enters: what the resolver or the client says. They must not contradict each other. */
function inputOf({ inputs }: Experience, { relationship, value }: Take) {
  const bound = inputs?.get(relationship.id);
  if (value !== undefined && bound !== undefined && value !== bound)
    throw new Refused(
      `${relationship.id} has two values: the resolver says "${value}", the client "${bound}"`,
    );
  return value ?? bound;
}

type PreparedInteraction = Readonly<{
  target: InteractionTarget;
  intent: InteractionIntent;
}>;

async function prepare(
  experience: Experience,
  reading: Reading,
  frame: Frame,
  intent: Take,
  plan: Route,
  expectations?: Expectations,
): Promise<
  Readonly<{
    conditions: readonly ConditionRecord[];
    namedSource: Named;
    expectedMember?: Member;
    interaction?: PreparedInteraction;
  }>
> {
  const { model } = experience;
  const { relationship: edge, source, direction } = intent;
  const stay = stayOf(frame, source);
  const trigger = triggerOf(edge);
  const context =
    trigger.kind !== "application"
      ? await verifyStay(reading, frame, source, expectations, "The source")
      : alone;
  const conditions = evaluateGuard(model, edge, intent.assuming);
  const namedSource = await namedStay(reading.view, stay);

  switch (trigger.kind) {
    case "application":
      return { conditions, namedSource };
    case "adjacent": {
      const member = stay.member;
      if (!member) throw new Refused("Adjacency needs an established member");
      if (plan.kind !== "enter" || !direction)
        throw new Refused("Adjacency needs a destination");
      const target = await adjacentTarget(
        reading,
        frame,
        stay,
        member,
        direction,
      );
      return {
        conditions,
        namedSource,
        expectedMember: target.member,
        interaction: {
          target: { locators: target.aim.locators },
          intent: { kind: "reach" },
        },
      };
    }
    case "command": {
      if (!trigger.command)
        throw new Refused("No Command for the relationship");
      const choices = await affordancesOf(reading, trigger.command, context);
      if (!choices.length)
        throw new NotRecognized(
          "No available Command affordance; revealing commands is not supported",
        );
      const picked = intent.through
        ? intent.through(choices)
        : choices.length === 1
          ? choices[0]
          : undefined;
      if (!picked || !choices.includes(picked))
        throw new Refused(
          `${edge.id} is offered by ${choices.length} objects and not one was selected`,
        );
      if (!picked.locators)
        throw new NotRecognized(
          `${edge.id} affordance has no unique portable locator`,
        );
      if (
        plan.kind === "enter" &&
        isCollection(model, plan.into.target) &&
        intent.through &&
        !intent.choice?.pick
      )
        throw new Refused(
          "Choose the intended collection destination as well as the command object",
        );
      const value = inputOf(experience, intent);
      const interactionIntent: InteractionIntent =
        value !== undefined ? { kind: "mutate", value } : { kind: "activate" };
      return {
        conditions,
        namedSource,
        interaction: {
          target: {
            locators: picked.locators,
            ...(plan.kind === "resume" && { returns: true as const }),
          },
          intent: interactionIntent,
        },
      };
    }
    default:
      return assertNever(trigger, "Unexpected trigger");
  }
}

async function realizeResolve(
  experience: Experience,
  frame: Frame,
  intent: Resolve,
  stepIndex: number,
  progression?: unknown,
): Promise<Realized> {
  const { model, session } = experience;
  const waiting = occurrenceOf(frame, intent.entry);
  if (
    waiting.kind !== "unresolved" ||
    waiting.collection !== intent.choice.collection
  )
    throw new Refused("Not an unresolved entry of the chosen collection");
  const plan = resolutionOf(model, waiting);
  const { value, expectations } = await recognizedView(
    session,
    waiting.entry,
    projected(experience, async (reading, expectations) => {
      const reached = await establish(
        reading,
        frame,
        plan,
        intent.choice,
        undefined,
        expectations,
      );
      if (intent.expected)
        await requireExpected(
          reading,
          reached.successor,
          intent.expected,
          expectations,
        );
      return {
        successor: reached.successor,
        step: {
          stepIndex,
          took: waiting.entry,
          conditions: observedConditions(intent),
          ...(await resultOf(reading, frame, reached)),
        },
      };
    }),
  );
  return {
    ...value,
    ...(progression !== undefined && { progression }),
    step: {
      ...value.step,
      ...(expectations && {
        materialisation: {
          relationship: waiting.entry,
          destination: destinationId(value.step.destination),
          before: [],
          after: expectations,
        },
      }),
    },
  };
}

async function realizeTake(
  experience: Experience,
  frame: Frame,
  intent: Take,
  stepIndex: number,
  progression?: unknown,
): Promise<Realized> {
  const { model, session } = experience;
  const offer = permittedIn(model, frame).find(
    (item) =>
      item.source === intent.source &&
      item.relationship.id === intent.relationship.id &&
      item.direction === intent.direction,
  );
  if (!offer) throw new Refused("The Graph does not permit the relationship");
  const { relationship: edge, source, direction } = offer;
  const plan = route(model, frame, offer, stepIndex);
  if (plan.kind === "enter" && plan.membership && !stayOf(frame, source).member)
    throw new Refused(`${edge.id} needs an established member`);
  const trigger = triggerOf(edge);
  if (
    intent.choice &&
    plan.kind === "enter" &&
    !enters(model, plan.into.target, intent.choice.collection, plan.into.entry)
  )
    throw new Refused("The relationship does not enter the chosen collection");

  const collectBefore =
    experience.materialising === true || Boolean(experience.strategy?.recover);
  const { value: prepared, expectations: before } = await recognizedView(
    session,
    source,
    async (view) => {
      const expectations: Expectations | undefined = collectBefore
        ? []
        : undefined;
      const value = await prepare(
        experience,
        { model, view },
        frame,
        { ...intent, ...offer },
        plan,
        expectations,
      );
      return { value, expectations };
    },
  );

  const performed: PerformedAction[] = [];
  let canonicalSteps: PhysicalStep[] = [];
  let fallbackSteps: PhysicalStep[] = [];
  let canonicalFailureMessage: string | undefined;
  let nextProgression: unknown = progression;
  const act = async () => {
    if (!prepared.interaction) return;
    const { strategy } = experience;
    if (!strategy)
      throw new Error(
        `No interaction strategy configured for ${session.inputMode}`,
      );
    const { target, intent: interactionIntent } = prepared.interaction;
    const derived = await strategy.derive(
      session.observation,
      target,
      interactionIntent,
      progression,
    );
    canonicalSteps = [...derived.steps];
    nextProgression = derived.progression;
    const attempt = await session.perform(canonicalSteps, { stepIndex });
    performed.push(...attempt.performed);
    if (attempt.kind === "succeeded") return;
    if (!strategy.recover)
      throw new Error(attempt.message, { cause: attempt.cause });
    if (!experience.continuation)
      throw new Error(
        `Canonical interaction failed (${attempt.message}); fallback refused: no continuation gate configured`,
        { cause: attempt.cause },
      );
    const auth = await experience.continuation(attempt.outcome, async () =>
      !before?.length
        ? true
        : (await session.read((view) => holdsAll(view, before))) === true,
    );
    if (auth.kind === "refused")
      throw new Error(
        `Canonical interaction failed (${attempt.message}); fallback refused: ${auth.reason}`,
        { cause: attempt.cause },
      );
    const recovered = await strategy.recover(
      session.recovery,
      target,
      interactionIntent,
    );
    if (recovered.kind === "none")
      throw new Error(
        `Canonical interaction failed (${attempt.message}); fallback found no safe route: ${recovered.reason}`,
        { cause: attempt.cause },
      );
    const fallbackAttempt = await session.perform(recovered.steps, {
      stepIndex,
    });
    performed.push(...fallbackAttempt.performed);
    if (fallbackAttempt.kind === "failed")
      throw new Error(
        `Canonical interaction failed (${attempt.message}); fallback failed: ${fallbackAttempt.message}`,
        { cause: fallbackAttempt.cause },
      );
    fallbackSteps = [...recovered.steps];
    canonicalFailureMessage = attempt.message;
  };
  const see = async (
    reading: Reading,
    expectations: Expectations | undefined,
  ) => {
    const reached = await establish(
      reading,
      frame,
      plan,
      intent.choice,
      prepared.expectedMember,
      expectations,
    );
    if (intent.expected)
      await requireExpected(
        reading,
        reached.successor,
        intent.expected,
        expectations,
      );
    if (plan.remove && reached.outcome !== "retained") {
      for (const item of subtree(frame, plan.remove.id)) {
        if (item.invocation && isStay(item)) {
          if (await isShown(reading, frame, item.id))
            throw new NotRecognized(`Invocation ${item.vertex} is still shown`);
          await recordAbsent(reading, expectations, item.vertex);
        }
      }
    }
    const effect = effectOf(edge);
    const verifier = effect ? experience.effects?.[effect] : undefined;
    const effectExpectations: Expectations | undefined = expectations
      ? []
      : undefined;
    if (verifier) {
      const outcome = await verifier({
        frame: reached.successor,
        at: reached.at,
        evaluate: async (condition, stayId = reached.at.id) =>
          evaluateAndRecord(
            reading,
            effectExpectations,
            condition,
            await situationOf(
              reading,
              reached.successor,
              stayId,
              effectExpectations,
            ),
          ),
      });
      if (outcome !== "holds")
        throw new NotRecognized(`${effect} was not verified`);
      if (
        effectExpectations &&
        !effectExpectations.some(({ subject }) =>
          isObservableCondition(model, subject),
        )
      )
        throw new Error(`${effect} has no portable verification requirement`);
    }
    return {
      successor: reached.successor,
      effectExpectations,
      result: {
        ...(await resultOf(reading, frame, reached)),
        ...(effect && {
          effect: {
            id: effect,
            standing: verifier
              ? ("verified" as const)
              : ("unverified" as const),
          },
        }),
      },
    };
  };
  try {
    const temporary =
      trigger.kind !== "application" &&
      plan.kind === "enter" &&
      hasApplicationExit(model, plan.into.target, plan.into.entry);
    const readDestination = projected(experience, see);
    const {
      value: { successor, result, effectExpectations },
      expectations: after,
    } = temporary
      ? await during(session, act, readDestination)
      : (await act(),
        await recognizedView(session, "Destination", readDestination));
    const conditions = [...prepared.conditions, ...observedConditions(intent)];
    const assumed = conditions
      .filter((condition) => condition.standing === "assumed")
      .map(({ id }) => id);
    const canonicalFailure: CanonicalFailure | undefined =
      canonicalFailureMessage !== undefined
        ? {
            stepIndex,
            relationship: edge.id,
            message: canonicalFailureMessage,
          }
        : undefined;
    return {
      successor,
      ...(nextProgression !== undefined && { progression: nextProgression }),
      step: {
        stepIndex,
        source: prepared.namedSource,
        took: edge.id,
        ...(direction ? { direction } : {}),
        conditions,
        ...(experience.materialising &&
          before &&
          after && {
            materialisation: {
              relationship: edge.id,
              source: prepared.namedSource.vertex,
              destination: destinationId(result.destination),
              ...(direction && { direction }),
              before,
              after,
              ...(prepared.interaction && {
                interaction: {
                  inputMode: session.inputMode,
                  steps: canonicalSteps,
                },
                ...(fallbackSteps.length && {
                  fallback: {
                    inputMode: session.inputMode,
                    steps: fallbackSteps,
                  },
                }),
              }),
              ...(temporary && { temporary: true as const }),
              ...(assumed.length && { assumed }),
              ...(result.effect && {
                effect:
                  result.effect.standing === "verified"
                    ? {
                        ...result.effect,
                        standing: "verified" as const,
                        expectations: effectExpectations!,
                      }
                    : { ...result.effect, standing: "unverified" as const },
              }),
            },
          }),
        ...(prepared.interaction
          ? {
              interaction: {
                inputMode: session.inputMode,
                performed,
              },
            }
          : {}),
        ...(canonicalFailure ? { canonicalFailure } : {}),
        ...result,
      },
    };
  } catch (cause) {
    throw new Unrealized(edge.id, performed, cause);
  }
}

export async function realize(
  experience: Experience,
  frame: Frame,
  intent: Take | Resolve,
  stepIndex = 0,
  progression?: unknown,
): Promise<Realized> {
  switch (intent.kind) {
    case "resolve":
      return realizeResolve(experience, frame, intent, stepIndex, progression);
    case "take":
      return realizeTake(experience, frame, intent, stepIndex, progression);
    default:
      return assertNever(intent, "Unexpected intent");
  }
}
