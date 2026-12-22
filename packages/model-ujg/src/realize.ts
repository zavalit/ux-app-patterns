// Recognition constructs the affected occurrence subtree directly. It never produces a second semantic tree.
import type { ModalitySelector, Session, View } from "./executor.ts";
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
  type Edit,
  type Entry,
  type Frame,
  type Member,
  type Occurrence,
  type OccurrenceId,
  type Return,
  type Offer,
} from "./frame.ts";
import { derivedFor, perform, type Performed } from "./interact.ts";
export type { Performed } from "./interact.ts";
import {
  enters,
  entriesInto,
  nodeOf,
  nodesOf,
  type Id,
  type Model,
} from "./model.ts";
import {
  affordancesOf,
  arrive,
  alone,
  candidates,
  evaluate,
  isShown,
  matches,
  NotRecognized,
  shown,
  situationOf,
  type Affordance,
  type Outcome,
  type Choice,
  type Context,
  type Reading,
} from "./observe.ts";

// An environment verifies a declared effect, independently of Graph recognition.
export type EffectVerifier = (
  reading: Reading,
  frame: Frame,
  at: Occurrence,
) => Promise<Outcome>;
export type Experience = Readonly<{
  model: Model;
  session: Session;
  modality: ModalitySelector;
  effects?: Readonly<Record<Id, EffectVerifier>>;
}>;
export type Take = Offer &
  Readonly<{
    through?: (affordances: readonly Affordance[]) => Affordance | undefined;
    value?: string;
    choice?: Choice;
    assuming?: readonly Id[];
  }>;
export type Resolve = Readonly<{ entry: OccurrenceId; choice: Choice }>;
export type Named = Readonly<{ id: OccurrenceId; vertex: Id; name?: string }>;
type Condition = Readonly<{ id: Id; standing: "observed" | "assumed" }>;
export type Step = Readonly<{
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
  destination: Named | Readonly<{ unresolved: Id }>;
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

// A read may be retried; physical interaction never is.
async function look<T>(
  experience: Experience,
  work: (reading: Reading) => Promise<T>,
): Promise<{ value: T } | { missing: string } | undefined> {
  try {
    return await experience.session.read(async (view) => ({
      value: await work({ model: experience.model, view }),
    }));
  } catch (error) {
    if (error instanceof NotRecognized) return { missing: error.message };
    throw error;
  }
}
export async function recognized<T>(
  experience: Experience,
  what: string,
  work: (reading: Reading) => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + experience.session.timeoutMs;
  let reason = "interface kept changing";
  do {
    const result = await look(experience, work);
    if (result && "value" in result) return result.value;
    if (result && "missing" in result) reason = result.missing;
  } while (Date.now() < deadline);
  throw new Refused(`${what} was not recognized: ${reason}`);
}

type Reached = Readonly<{
  successor: Frame;
  at: Occurrence;
  outcome: Step["outcome"];
}>;

// An open child entry is selected by recognition, not entry order or the input modality.
async function selectEntry(
  reading: Reading,
  journey: Id,
  explicit: Id | undefined,
  context: Context,
): Promise<Entry> {
  const { model } = reading;
  const entries = entriesInto(model, journey, explicit).map((id) =>
    entryFor(model, journey, id),
  );
  if (entries.length === 1) return entries[0]!;
  const recognized: Entry[] = [];
  for (const entry of entries) {
    const target = model.nodes.get(entry.target);
    const shown =
      target?.type === "StateCollection"
        ? (await candidates(reading, target.id, context)).length > 0 ||
          (target.emptyState &&
            (await matches(reading, target.emptyState, context.scope)).length >
              0)
        : (await matches(reading, entry.target, context.scope)).length > 0;
    if (shown) recognized.push(entry);
  }
  if (recognized.length !== 1)
    throw new NotRecognized(
      `${journey} has ${recognized.length} recognized entries; exactly one is required`,
    );
  return recognized[0]!;
}

// Only a new subtree is constructed recursively. Each choice follows one entry, never a global scan.
async function descendants(
  reading: Reading,
  at: Occurrence,
  via: Entry,
  context: Context,
  fresh: () => OccurrenceId,
  choice?: Choice,
): Promise<readonly Occurrence[]> {
  const { model } = reading;
  const children: Entry[] = [];
  if (isStay(at) && model.nodes.get(at.vertex)?.type === "CompositeState")
    for (const journey of nodeOf(model, at.vertex, "CompositeState")
      .subjourneys)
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
    const arrived = await arrive(reading, child, context, fresh, wanted);
    items.push(
      ...(await descendants(
        reading,
        arrived.at,
        child,
        arrived.context,
        fresh,
        wanted?.collection === child.target ? undefined : wanted,
      )),
    );
  }
  return items;
}

async function establish(
  reading: Reading,
  frame: Frame,
  edit: Edit | Return,
  choice?: Choice,
): Promise<Reached> {
  if ("resume" in edit) {
    const successor = splice(frame, edit.remove, [], frame.next);
    if (!(await isShown(reading, successor, edit.resume.id)))
      throw new NotRecognized("The resumed State is not shown");
    return { successor, at: edit.resume, outcome: "resumed" };
  }
  const { into, remove } = edit;
  const current = remove && isStay(remove) ? remove : undefined;
  const context = into.invocation
    ? alone
    : await situationOf(reading, frame, into.parent);
  let next = frame.next;
  const fresh = () => `o${next++}`;
  const arrival = await arrive(
    reading,
    into,
    context,
    fresh,
    choice,
    current?.member,
    edit.accepts,
  );
  const { at } = arrival;
  const childChoice = choice?.collection === into.target ? undefined : choice;
  if (
    edit.retain &&
    current &&
    isStay(at) &&
    current.vertex === at.vertex &&
    sameMember(current.member, at.member)
  ) {
    if (childChoice)
      throw new NotRecognized("The requested collection was not entered");
    const kept =
      at.member && at.member.ref !== current.member?.ref
        ? { ...current, member: at.member }
        : current;
    return {
      successor:
        kept === current
          ? frame
          : {
              ...frame,
              items: frame.items.map((item) =>
                item === current ? kept : item,
              ),
            },
      at: kept,
      outcome: "retained",
    };
  }
  const added = await descendants(
    reading,
    at,
    into,
    arrival.context,
    fresh,
    childChoice,
  );
  return {
    successor: splice(frame, remove, added, next),
    at,
    outcome: "entered",
  };
}

export async function open(
  experience: Experience,
  journey: Id,
): Promise<Frame> {
  const edit = { into: entryFor(experience.model, journey) };
  return (
    await recognized(experience, journey, (reading) =>
      establish(reading, empty, edit),
    )
  ).successor;
}

async function named(
  view: View,
  occurrence: Occurrence,
): Promise<Step["destination"]> {
  if (!isStay(occurrence)) return { unresolved: occurrence.collection };
  const { id, vertex, member } = occurrence;
  const name = member && (await view.describe(member.ref)).name;
  return { id, vertex, ...(name !== undefined ? { name } : {}) };
}
async function resultOf(reading: Reading, before: Frame, reached: Reached) {
  const ids = new Set(before.items.map(({ id }) => id));
  const entered: Named[] = [];
  for (const item of reached.successor.items) {
    if (isStay(item) && !ids.has(item.id))
      entered.push((await named(reading.view, item)) as Named);
  }
  return {
    outcome: reached.outcome,
    entered,
    destination: await named(reading.view, reached.at),
  };
}

async function during<T>(
  experience: Experience,
  act: () => Promise<void>,
  see: (reading: Reading) => Promise<T>,
) {
  const initial = await look(experience, see);
  let absent = Boolean(initial && "missing" in initial);
  let deadline = Infinity;
  let failed = false;
  const watch = async () => {
    while (!failed && Date.now() < deadline) {
      const result = await look(experience, see);
      if (result && "missing" in result) absent = true;
      if (result && "value" in result && absent) return result.value;
    }
    throw new NotRecognized("The temporary destination was not observed");
  };
  const [observed, performed] = await Promise.allSettled([
    watch(),
    act()
      .catch((error) => {
        failed = true;
        throw error;
      })
      .finally(() => {
        deadline = Date.now() + experience.session.timeoutMs;
      }),
  ]);
  if (performed.status === "rejected") throw performed.reason;
  if (observed.status === "rejected") throw observed.reason;
  return observed.value;
}

const choiceConditions = (choice?: Choice): readonly Condition[] =>
  (choice?.conditions ?? []).map((id) => ({ id, standing: "observed" }));

// Bind a single relationship to the live source, chosen command and permitted destination.
// All of this is read-only. The result is local to this one realization.
async function prepare(
  experience: Experience,
  reading: Reading,
  frame: Frame,
  intent: Take,
  edit: Edit | Return,
) {
  const { model, session } = experience;
  const { relationship: edge, source, direction } = intent;
  const stay = stayOf(frame, source);
  const application = edge.type === "ApplicationTransition";
  const observableGuard =
    "condition" in edge &&
    edge.condition &&
    model.nodes.get(edge.condition)?.type === "ObservableCondition";
  const context =
    !application || observableGuard
      ? await situationOf(reading, frame, source)
      : alone;
  if (!application && !(await shown(reading, stay, context)))
    throw new NotRecognized("The source is not shown");
  const conditions: Condition[] = [];
  if ("condition" in edge && edge.condition) {
    const observed = await evaluate(reading, edge.condition, context);
    if (observed === "holds")
      conditions.push({ id: edge.condition, standing: "observed" });
    else if (model.nodes.get(edge.condition)?.type === "Condition") {
      if (!intent.assuming?.includes(edge.condition))
        throw new Refused(
          `${edge.condition} cannot be observed and was not assumed`,
        );
      conditions.push({ id: edge.condition, standing: "assumed" });
    } else throw new Refused(`${edge.condition} does not hold`);
  }
  const liveRef =
    stay.member && (await context.roots.get(stay.member.collection)?.())?.[0];
  const namedSource = (await named(
    reading.view,
    liveRef && stay.member
      ? { ...stay, member: { ...stay.member, ref: liveRef } }
      : stay,
  )) as Named;
  if (application) return { conditions, namedSource, edit };
  const modality = experience.modality.select(session.modalities);
  if (edge.type === "AdjacentTransition") {
    const member = stay.member;
    if (!member) throw new Refused("Adjacency needs an established member");
    const context = await situationOf(
      reading,
      frame,
      stay.invocation ? undefined : stay.parent,
    );
    const shown = await candidates(reading, member.collection, context);
    const index = shown.findIndex((item) => sameMember(item.member, member));
    const target = shown[index + (direction === "forward" ? 1 : -1)];
    if (index < 0 || !target)
      throw new NotRecognized("There is no adjacent member");
    if (!("into" in edit)) throw new Refused("Adjacency needs a destination");
    const aim = {
      ref: target.member.ref,
      ...(await reading.view.describe(target.member.ref)),
    };
    return {
      conditions,
      namedSource,
      edit: {
        ...edit,
        accepts: (candidate: Member) => sameMember(candidate, target.member),
      },
      interaction: {
        modality,
        actions: derivedFor(modality, aim, edge, intent.value),
      },
    };
  }
  const command = "command" in edge ? edge.command : undefined;
  if (!command) throw new Refused("No Command for the relationship");
  const choices = await affordancesOf(reading, frame, source, command, context);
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
    "into" in edit &&
    model.nodes.get(edit.into.target)?.type === "StateCollection" &&
    intent.through &&
    !intent.choice?.pick
  )
    throw new Refused(
      "Choose the intended collection destination as well as the command object",
    );
  return {
    conditions,
    namedSource,
    edit,
    interaction: {
      modality,
      actions: derivedFor(modality, picked, edge, intent.value),
    },
  };
}

export async function realize(
  experience: Experience,
  frame: Frame,
  intent: Take | Resolve,
): Promise<Realized> {
  const { model, session } = experience;
  if ("entry" in intent) {
    const waiting = occurrenceOf(frame, intent.entry);
    if (isStay(waiting) || waiting.collection !== intent.choice.collection)
      throw new Refused("Not an unresolved entry of the chosen collection");
    const edit = {
      remove: waiting,
      into: {
        ...entryFor(model, waiting.journey, waiting.entry),
        parent: waiting.parent,
        invocation: waiting.invocation,
        slot: waiting.slot,
      },
    };
    return recognized(experience, waiting.entry, async (reading) => {
      const reached = await establish(reading, frame, edit, intent.choice);
      return {
        successor: reached.successor,
        step: {
          took: waiting.entry,
          conditions: choiceConditions(intent.choice),
          ...(await resultOf(reading, frame, reached)),
        },
      };
    });
  }

  const offer = permittedIn(model, frame).find(
    (item) =>
      item.source === intent.source &&
      item.relationship.id === intent.relationship.id &&
      item.direction === intent.direction,
  );
  if (!offer) throw new Refused("The Graph does not permit the relationship");
  const { relationship: edge, source, direction } = offer;
  const edit = route(model, frame, offer);
  const application = edge.type === "ApplicationTransition";
  if (
    intent.choice &&
    (!("into" in edit) ||
      !enters(
        model,
        edit.into.target,
        intent.choice.collection,
        edit.into.entry,
      ))
  )
    throw new Refused("The relationship does not enter the chosen collection");

  const prepared = await recognized(experience, source, (reading) =>
    prepare(experience, reading, frame, { ...intent, ...offer }, edit),
  );

  const performed: Performed[] = [];
  const act = async () => {
    if (prepared.interaction)
      await perform(
        session.hand(prepared.interaction.modality),
        prepared.interaction.actions,
        performed,
      );
  };
  const see = async (reading: Reading) => {
    const edit = prepared.edit;
    const reached = await establish(reading, frame, edit, intent.choice);
    // A closed invocation must disappear. Ordinary co-present source States need not.
    if (edit.remove && reached.outcome !== "retained") {
      for (const item of subtree(frame, edit.remove.id)) {
        if (
          item.invocation &&
          isStay(item) &&
          (await isShown(reading, frame, item.id))
        )
          throw new NotRecognized(`Invocation ${item.vertex} is still shown`);
      }
    }
    const effect = "effect" in edge && edge.effect;
    const verifier = effect ? experience.effects?.[effect] : undefined;
    if (
      verifier &&
      (await verifier(reading, reached.successor, reached.at)) !== "holds"
    )
      throw new NotRecognized(`${effect} was not verified`);
    return {
      successor: reached.successor,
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
      !application &&
      "into" in edit &&
      nodesOf(model, "ApplicationTransition").some(({ from }) =>
        enters(model, edit.into.target, from, edit.into.entry),
      );
    const { successor, result } = temporary
      ? await during(experience, act, see)
      : (await act(), await recognized(experience, "Destination", see));
    return {
      successor,
      step: {
        source: prepared.namedSource,
        took: edge.id,
        ...(direction ? { direction } : {}),
        conditions: [
          ...prepared.conditions,
          ...choiceConditions(intent.choice),
        ],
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
