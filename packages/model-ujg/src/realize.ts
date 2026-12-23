// Recognition constructs the affected occurrence subtree directly. It never produces a second semantic tree.
import {
  awaitRead,
  during,
  Missing,
  type Check,
  type ModalitySelector,
  type PhysicalStep,
  type RelationshipMaterialisation,
  type Session,
  type View,
} from "@ux-app-patterns/execution-model";
import {
  empty,
  entryFor,
  isStay,
  occurrenceOf,
  permittedIn,
  route,
  sameMember,
  splice,
  stayOf,
  subtree,
  type Entry,
  type Frame,
  type Member,
  type MemberPolicy,
  type Occurrence,
  type OccurrenceId,
  type Offer,
  type Route,
  type Stay,
} from "./frame.ts";
import { derivedFor, perform, type Performed } from "./interact.ts";
export type { Performed } from "./interact.ts";
import {
  assertNever,
  conditionOf,
  effectOf,
  enters,
  hasApplicationExit,
  isCollection,
  isObservableCondition,
  subjourneysOf,
  triggerOf,
  type Id,
  type Model,
  type Relationship,
} from "./model.ts";
import {
  adjacentTarget,
  affordancesOf,
  aimOf,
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
  type Checks,
  type Choice,
  type Context,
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
  modality: ModalitySelector;
  effects?: Readonly<Record<Id, EffectVerifier>>;
  materialising?: true;
}>;
export type Take = Offer &
  Readonly<{
    kind: "take";
    through?: (affordances: readonly Affordance[]) => Affordance | undefined;
    value?: string;
    choice?: Choice;
    assuming?: readonly Id[];
  }>;
export type Resolve = Readonly<{
  kind: "resolve";
  entry: OccurrenceId;
  choice: Choice;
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
type Condition = Readonly<{ id: Id; standing: "observed" | "assumed" }>;
export type Step = Readonly<{
  materialisation?: RelationshipMaterialisation;
  source?: Named;
  took: Id;
  direction?: Offer["direction"];
  conditions: readonly Condition[];
  effect?: Readonly<{ id: Id; standing: "verified" | "unverified" }>;
  interaction?: Readonly<{
    modality: Id;
    performed: readonly Performed[];
  }>;
  outcome: "entered" | "retained" | "resumed";
  destination: Destination;
  entered: readonly Named[];
}>;
export type Realized = Readonly<{ successor: Frame; step: Step }>;
export class Refused extends Error {
  override name = "Refused";
}
export class Unrealized extends Error {
  override name = "Unrealized";
  readonly performed: readonly Performed[];
  constructor(
    relationship: Id,
    performed: readonly Performed[],
    cause: unknown,
  ) {
    super(
      `${relationship} was not realized: ${cause instanceof Error ? cause.message : cause}`,
      { cause },
    );
    this.performed = performed;
  }
}

// A read is retried as a whole; checks from a discarded read are discarded with it.
function projected<T>(
  experience: Experience,
  work: (reading: Reading, checks: Checks | undefined) => Promise<T>,
) {
  return async (view: View) => {
    const checks: Checks | undefined = experience.materialising
      ? []
      : undefined;
    const value = await work({ model: experience.model, view }, checks);
    return { value, checks };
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
}>;

// Only a new subtree is constructed recursively. Each choice follows one entry, never a global scan.
async function descendants(
  reading: Reading,
  at: Occurrence,
  via: Entry,
  context: Context,
  fresh: () => OccurrenceId,
  choice?: Choice,
  checks?: Checks,
): Promise<readonly Occurrence[]> {
  const { model } = reading;
  const children: Entry[] = [];
  if (isStay(at))
    for (const journey of subjourneysOf(model, at.vertex))
      children.push({
        ...(await selectEntry(reading, journey, via.entry, context)),
        parent: at.id,
      });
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
      child,
      context,
      fresh,
      wanted,
      undefined,
      undefined,
      checks,
    );
    items.push(
      ...(await descendants(
        reading,
        arrived.at,
        child,
        arrived.context,
        fresh,
        wanted?.collection === child.target ? undefined : wanted,
        checks,
      )),
    );
  }
  return items;
}

function acceptsFor(
  membership: MemberPolicy | undefined,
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
      return assertNever(membership, "Unexpected member policy");
  }
}

async function establish(
  reading: Reading,
  frame: Frame,
  plan: Route,
  choice?: Choice,
  expectedMember?: Member,
  checks?: Checks,
): Promise<Reached> {
  switch (plan.kind) {
    case "resume": {
      const successor = splice(frame, plan.remove, [], frame.next);
      await verifyStay(
        reading,
        successor,
        plan.resume.id,
        checks,
        "The resumed State",
      );
      return { successor, at: plan.resume, outcome: "resumed" };
    }
    case "enter": {
      const { into, remove } = plan;
      const current = remove && isStay(remove) ? remove : undefined;
      const context = into.invocation
        ? alone
        : await situationOf(reading, frame, into.parent, checks);
      let next = frame.next;
      const fresh = () => `o${next++}`;
      const arrival = await arrive(
        reading,
        into,
        context,
        fresh,
        choice,
        current?.member,
        acceptsFor(plan.membership, current?.member, expectedMember),
        checks,
      );
      const { at } = arrival;
      const childChoice =
        choice?.collection === into.target ? undefined : choice;
      if (
        plan.retain &&
        current &&
        isStay(at) &&
        current.vertex === at.vertex &&
        sameMember(current.member, at.member)
      ) {
        if (childChoice)
          throw new NotRecognized("The requested collection was not entered");
        return { successor: frame, at: current, outcome: "retained" };
      }
      const added = await descendants(
        reading,
        at,
        into,
        arrival.context,
        fresh,
        childChoice,
        checks,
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
  record?: (checks: readonly Check[]) => void,
): Promise<Frame> {
  const plan: Route = {
    kind: "enter",
    into: entryFor(experience.model, journey),
  };
  const reached = await recognizedView(
    experience.session,
    journey,
    projected(experience, (reading, checks) =>
      establish(reading, empty, plan, undefined, undefined, checks),
    ),
  );
  if (reached.checks) record?.(reached.checks);
  return reached.value.successor;
}

async function namedStay(view: View, stay: Stay): Promise<Named> {
  const { id, vertex, member } = stay;
  const name = member && (await view.describe(member.ref)).name;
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
  };
}

const choiceConditions = (choice?: Choice): readonly Condition[] =>
  (choice?.conditions ?? []).map((id) => ({ id, standing: "observed" }));

function evaluateGuard(
  model: Model,
  edge: Relationship,
  assuming?: readonly Id[],
): readonly Condition[] {
  const guard = conditionOf(model, edge);
  if (!guard) return [];
  if (!assuming?.includes(guard))
    throw new Refused(`${guard} cannot be observed and was not assumed`);
  return [{ id: guard, standing: "assumed" }];
}

// Bind a single relationship to the live source, chosen command and permitted destination.
// All of this is read-only. The result is local to this one realization.
async function prepare(
  experience: Experience,
  reading: Reading,
  frame: Frame,
  intent: Take,
  plan: Route,
  checks?: Checks,
) {
  const { model, session } = experience;
  const { relationship: edge, source, direction } = intent;
  const stay = stayOf(frame, source);
  const trigger = triggerOf(edge);
  const materialising = Boolean(checks);
  const context =
    trigger.kind !== "application"
      ? await verifyStay(reading, frame, source, checks, "The source")
      : alone;
  const conditions = evaluateGuard(model, edge, intent.assuming);
  const namedSource = await namedStay(reading.view, stay);

  switch (trigger.kind) {
    case "application":
      return { conditions, namedSource };
    case "adjacent": {
      const modality = experience.modality.select(session.modalities);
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
        materialising,
      );
      return {
        conditions,
        namedSource,
        expectedMember: target.member,
        interaction: {
          modality,
          actions: derivedFor(modality, target.aim, { kind: "reach" }),
        },
      };
    }
    case "command": {
      const modality = experience.modality.select(session.modalities);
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
      // A chosen command object does not identify a destination on another Surface.
      // The resolver must express that intent, rather than let retention choose for it.
      if (
        plan.kind === "enter" &&
        isCollection(model, plan.into.target) &&
        intent.through &&
        !intent.choice?.pick
      )
        throw new Refused(
          "Choose the intended collection destination as well as the command object",
        );
      const interactionIntent =
        intent.value !== undefined
          ? ({ kind: "mutate", value: intent.value } as const)
          : ({ kind: "activate" } as const);
      return {
        conditions,
        namedSource,
        interaction: {
          modality,
          actions: derivedFor(
            modality,
            await aimOf(reading, picked, context, materialising),
            interactionIntent,
          ),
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
): Promise<Realized> {
  const { model, session } = experience;
  const waiting = occurrenceOf(frame, intent.entry);
  if (
    waiting.kind !== "unresolved" ||
    waiting.collection !== intent.choice.collection
  )
    throw new Refused("Not an unresolved entry of the chosen collection");
  const plan: Route = {
    kind: "enter",
    remove: waiting,
    into: {
      ...entryFor(model, waiting.journey, waiting.entry),
      parent: waiting.parent,
      invocation: waiting.invocation,
      slot: waiting.slot,
    },
  };
  const { value, checks } = await recognizedView(
    session,
    waiting.entry,
    projected(experience, async (reading, checks) => {
      const reached = await establish(
        reading,
        frame,
        plan,
        intent.choice,
        undefined,
        checks,
      );
      return {
        successor: reached.successor,
        step: {
          took: waiting.entry,
          conditions: choiceConditions(intent.choice),
          ...(await resultOf(reading, frame, reached)),
        },
      };
    }),
  );
  return {
    ...value,
    step: {
      ...value.step,
      ...(checks && {
        materialisation: {
          relationship: waiting.entry,
          destination: destinationId(value.step.destination),
          before: [],
          after: checks,
        },
      }),
    },
  };
}

async function realizeTake(
  experience: Experience,
  frame: Frame,
  intent: Take,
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
  const plan = route(model, frame, offer);
  const trigger = triggerOf(edge);
  if (
    intent.choice &&
    (plan.kind !== "enter" ||
      !enters(
        model,
        plan.into.target,
        intent.choice.collection,
        plan.into.entry,
      ))
  )
    throw new Refused("The relationship does not enter the chosen collection");

  const { value: prepared, checks: before } = await recognizedView(
    session,
    source,
    projected(experience, (reading, checks) =>
      prepare(
        experience,
        reading,
        frame,
        { ...intent, ...offer },
        plan,
        checks,
      ),
    ),
  );

  const performed: Performed[] = [];
  const steps: PhysicalStep[] = [];
  const act = async () => {
    if (prepared.interaction)
      await perform(
        session.hand(prepared.interaction.modality),
        prepared.interaction.modality,
        prepared.interaction.actions,
        performed,
        before ? { session, steps } : undefined,
      );
  };
  const see = async (reading: Reading, checks: Checks | undefined) => {
    const reached = await establish(
      reading,
      frame,
      plan,
      intent.choice,
      prepared.expectedMember,
      checks,
    );
    // A closed invocation must disappear. Ordinary co-present source States need not.
    if (plan.remove && reached.outcome !== "retained") {
      for (const item of subtree(frame, plan.remove.id)) {
        if (item.invocation && isStay(item)) {
          if (await isShown(reading, frame, item.id))
            throw new NotRecognized(`Invocation ${item.vertex} is still shown`);
          await recordAbsent(reading, checks, item.vertex);
        }
      }
    }
    const effect = effectOf(edge);
    const verifier = effect ? experience.effects?.[effect] : undefined;
    const effectChecks: Checks | undefined = checks ? [] : undefined;
    if (verifier) {
      const outcome = await verifier({
        frame: reached.successor,
        at: reached.at,
        evaluate: async (condition, stayId = reached.at.id) =>
          evaluateAndRecord(
            reading,
            effectChecks,
            condition,
            await situationOf(reading, reached.successor, stayId, effectChecks),
          ),
      });
      if (outcome !== "holds")
        throw new NotRecognized(`${effect} was not verified`);
      if (
        effectChecks &&
        !effectChecks.some(({ subject }) =>
          isObservableCondition(model, subject),
        )
      )
        throw new Error(`${effect} has no portable verification requirement`);
    }
    return {
      successor: reached.successor,
      effectChecks,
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
      value: { successor, result, effectChecks },
      checks: after,
    } = temporary
      ? await during(session, act, readDestination)
      : (await act(),
        await recognizedView(session, "Destination", readDestination));
    const conditions = [
      ...prepared.conditions,
      ...choiceConditions(intent.choice),
    ];
    const assumed = conditions
      .filter((condition) => condition.standing === "assumed")
      .map(({ id }) => id);
    return {
      successor,
      step: {
        source: prepared.namedSource,
        took: edge.id,
        ...(direction ? { direction } : {}),
        conditions,
        ...(before &&
          after && {
            materialisation: {
              relationship: edge.id,
              source: prepared.namedSource.vertex,
              destination: destinationId(result.destination),
              ...(direction && { direction }),
              before,
              after,
              ...(prepared.interaction && {
                interaction: { modality: prepared.interaction.modality, steps },
              }),
              ...(temporary && { temporary: true as const }),
              ...(assumed.length && { assumed }),
              ...(result.effect && {
                effect:
                  result.effect.standing === "verified"
                    ? {
                        ...result.effect,
                        standing: "verified" as const,
                        checks: effectChecks!,
                      }
                    : { ...result.effect, standing: "unverified" as const },
              }),
            },
          }),
        ...(prepared.interaction
          ? {
              interaction: {
                modality: prepared.interaction.modality,
                performed,
              },
            }
          : {}),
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
): Promise<Realized> {
  switch (intent.kind) {
    case "resolve":
      return realizeResolve(experience, frame, intent);
    case "take":
      return realizeTake(experience, frame, intent);
    default:
      return assertNever(intent, "Unexpected intent");
  }
}
