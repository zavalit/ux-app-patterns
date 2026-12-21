// Realizes one relationship: authorizes it in the current Frame, settles where it leads, performs its interaction, and
// recognizes that destination. A successor Frame exists only when it was recognized. Whether the application did what
// was intended is not judged here.
import type {
  Description,
  ModalitySelector,
  Session,
  View,
} from "./executor.ts";
import {
  closedBy,
  complete,
  enter,
  entryOf,
  hostOf,
  invokerOf,
  isMemberTransition,
  isStay,
  permittedIn,
  resolveEntry,
  siblingOf,
  stayOf,
  staysOf,
  unresolvedOf,
  type Frame,
  type OccurrenceId,
  type Offer,
  type Place,
  type Stay,
  type Unresolved,
} from "./frame.ts";
import {
  authoredFor,
  derivedFor,
  type Action,
  type Selected,
} from "./interact.ts";
import {
  collectionOf,
  enters,
  isOf,
  nodeOf,
  nodesOf,
  type Id,
  type Model,
} from "./model.ts";
import {
  affordancesOf,
  evaluate,
  findFrom,
  isShown,
  NotRecognized,
  observeMembers,
  recognizeDestination,
  situationOf,
  type Affordance,
  type Choice,
  type Destination,
  type Observed,
  type Reading,
} from "./observe.ts";

export type Experience = Readonly<{
  model: Model;
  session: Session;
  modality: ModalitySelector;
}>;

/** A relationship to take, with what the model leaves open about it. */
export type Take = Offer &
  Readonly<{
    /** Selects among several objects that offer the relationship. */
    through?: (affordances: readonly Affordance[]) => Affordance | undefined;
    value?: string;
    /** The member to establish where the relationship enters a collection. */
    choice?: Choice;
    /** Conditions that cannot be observed and are taken to hold. */
    assuming?: readonly Id[];
  }>;

/** A member to establish at an entry that is unresolved. */
export type Resolve = Readonly<{ entry: OccurrenceId; choice: Choice }>;

export type Performed = Description &
  Readonly<{ kind: Action["kind"]; value?: string }>;

/** An occurrence as a record names it. */
export type Named = Readonly<{ id: OccurrenceId; vertex: Id; name?: string }>;

/** What was done and recognized. It is written once and never read to decide anything. */
export type Step = Readonly<{
  source?: Named;
  /** The relationship, or the entry that was resolved. */
  took: Id;
  direction?: Offer["direction"];
  conditions: readonly Readonly<{ id: Id; standing: "observed" | "assumed" }>[];
  /** Absent when nobody acted on the interface. */
  interaction?: Readonly<{
    modality: Id;
    /** Absent when it was derived. */
    materialization?: Id;
    performed: readonly Performed[];
  }>;
  /** What the destination is for the occurrences of the Frame. It says nothing about effects in the application. */
  outcome: "entered" | "retained" | "resumed";
  destination: Named | Readonly<{ unresolved: Id }>;
  entered: readonly Named[];
}>;

export type Realized = Readonly<{ successor: Frame; step: Step }>;

/** The intent was not permitted or not determined. The interface was not acted on. */
export class Refused extends Error {
  override name = "Refused";
}

/** The interaction could not be completed, or its destination was not recognized. There is no successor. */
export class Unrealized extends Error {
  override name = "Unrealized";
  readonly performed: readonly Performed[];
  constructor(
    relationship: Id,
    performed: readonly Performed[],
    cause: unknown,
  ) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`${relationship} was not realized: ${reason}`, { cause });
    this.performed = performed;
  }
}

/** One consistent look, or the reason why it did not show what was asked for. */
async function look<T>(
  { model, session }: Experience,
  work: (reading: Reading) => Promise<T>,
): Promise<Readonly<{ seen: T }> | Readonly<{ missing: string }>> {
  const deadline = Date.now() + session.timeoutMs;
  try {
    do {
      const read = await session.read(async (view) => ({
        seen: await work({ model, view }),
      }));
      if (read) return read;
    } while (Date.now() < deadline);
  } catch (error) {
    if (error instanceof NotRecognized) return { missing: error.message };
    throw error;
  }
  throw new Refused("The interface kept changing while it was read");
}

/** Looks until something is recognized. Looking changes nothing, so it can be repeated. */
export async function recognized<T>(
  experience: Experience,
  what: string,
  work: (reading: Reading) => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + experience.session.timeoutMs;
  for (;;) {
    const result = await look(experience, work);
    if ("seen" in result) return result.seen;
    if (Date.now() >= deadline)
      throw new Refused(`${what} was not recognized: ${result.missing}`);
  }
}

/** The offer of the Graph that `take` asks for. */
function permittedOffer(model: Model, frame: Frame, take: Take): Offer {
  const { relationship, source, direction } = take;
  const permitted = permittedIn(model, frame).find(
    (offer) =>
      offer.relationship.id === relationship.id &&
      offer.source === source &&
      offer.direction === direction,
  );
  if (!permitted)
    throw new Refused(
      `The Graph does not permit ${relationship.id} at ${source}`,
    );
  return permitted;
}

/** The member beside the source, which stays the destination whatever the interaction does to the order. */
async function neighborOf(
  experience: Experience,
  frame: Frame,
  offer: Offer,
): Promise<Observed> {
  const { relationship, source, direction } = offer;
  const { member } = stayOf(frame, source);
  if (!member)
    throw new Refused(`Unsupported: ${relationship.id} is not between members`);
  const host = hostOf(experience.model, frame, offer)?.id;
  return recognized(
    experience,
    `The neighbor of ${source}`,
    async (reading) => {
      const members = await observeMembers(
        reading,
        await situationOf(reading, frame, host),
        member.collection,
        member,
      );
      const from = members.findIndex(({ isCurrent }) => isCurrent);
      const neighbor = members[from + (direction === "forward" ? 1 : -1)];
      if (from === -1 || !neighbor)
        throw new NotRecognized(`no member is ${direction} of it`);
      return neighbor;
    },
  );
}

type Goal = Destination | Readonly<{ kind: "exit" }>;

/** Where every other relationship leads according to the Graph. */
function goalOf(
  model: Model,
  frame: Frame,
  { relationship, source }: Offer,
): Goal {
  if (!("to" in relationship))
    return { kind: "entry", entry: entryOf(relationship) };
  const { to } = relationship;
  if (isOf(model.nodes.get(to), "JourneyExit")) return { kind: "exit" };
  const { vertex, member } = stayOf(frame, source);
  if (member && isMemberTransition(model, relationship))
    return { kind: "anotherMember", than: member };
  if (member && to === vertex) return { kind: "member", member };
  if (collectionOf(model, to))
    throw new Refused(
      `Unsupported: ${relationship.id} names a member State without a member`,
    );
  return { kind: "vertex", vertex: to };
}

const toEntryOf = ({ relationship }: Offer): Id | undefined =>
  "toEntry" in relationship ? relationship.toEntry : undefined;

/** Whether `offer` can establish `target`, a vertex or a collection, where it leads. */
function leadsTo(model: Model, offer: Offer, goal: Goal, target: Id): boolean {
  if (goal.kind === "exit" || goal.kind === "member") return false;
  if (goal.kind === "anotherMember") return goal.than.collection === target;
  const vertex =
    goal.kind === "vertex"
      ? goal.vertex
      : nodeOf(model, goal.entry, "JourneyEntry").state;
  return enters(model, vertex, target, toEntryOf(offer));
}

/** Whether the application can leave by itself what `offer` establishes, so that it may be there only briefly. */
const isTemporary = (model: Model, offer: Offer, goal: Goal): boolean =>
  nodesOf(model, "ApplicationTransition").some(({ from }) =>
    leadsTo(model, offer, goal, from),
  );

/** Sees that the source is there and that the Condition of the relationship holds or is assumed. */
async function authorize(
  experience: Experience,
  frame: Frame,
  { relationship, source, assuming = [] }: Take,
): Promise<Readonly<{ named: Named; conditions: Step["conditions"] }>> {
  const { model } = experience;
  const id = "condition" in relationship ? relationship.condition : undefined;
  // The application may have left the source of its own transition already.
  const isLeft = relationship.type === "ApplicationTransition";
  const [named, outcome] = await recognized(
    experience,
    `The source ${source}`,
    async (reading) => {
      if (!isLeft && !(await isShown(reading, frame, source)))
        throw new NotRecognized("it is not shown");
      return [
        await nameOf(reading.view, stayOf(frame, source)),
        id &&
          (await evaluate(
            reading,
            id,
            await situationOf(reading, frame, source),
          )),
      ];
    },
  );
  if (!id) return { named, conditions: [] };
  if (outcome === "holds")
    return { named, conditions: [{ id, standing: "observed" }] };
  const isObservable = isOf(model.nodes.get(id), "ObservableCondition");
  if (isObservable || !assuming.includes(id))
    throw new Refused(
      `${relationship.id} requires ${id}, which ${isObservable ? `is observed as "${outcome}"` : "cannot be observed and was not assumed"}`,
    );
  return { named, conditions: [{ id, standing: "assumed" }] };
}

/** The one object that offers the relationship. */
async function affordanceFor(
  reading: Reading,
  frame: Frame,
  { through, ...offer }: Take,
): Promise<Affordance> {
  const { id } = offer.relationship;
  const affordances = await affordancesOf(reading, frame, offer);
  if (!affordances.length) throw new NotRecognized("there is none");
  const selected = through
    ? through(affordances)
    : affordances.length === 1
      ? affordances[0]
      : undefined;
  if (!selected || !affordances.includes(selected))
    throw new Refused(
      `${id} is offered by ${affordances.length} objects and not one was selected`,
    );
  return selected;
}

type Interaction = Readonly<{
  by: Omit<NonNullable<Step["interaction"]>, "performed">;
  actions: readonly Action[];
}>;

/** How the relationship is taken. A `neighbor` is pointed at itself; everything else needs an object that offers it. */
async function prepare(
  experience: Experience,
  frame: Frame,
  take: Take,
  neighbor: Selected | undefined,
): Promise<Interaction> {
  const { model, session } = experience;
  const { relationship, source, value } = take;
  const modality = experience.modality.select(session.modalities);
  const authored = authoredFor(model, frame, take, modality, value);
  if (!authored) {
    const object =
      neighbor ??
      (await recognized(
        experience,
        `An object that offers ${relationship.id}`,
        (reading) => affordanceFor(reading, frame, take),
      ));
    return {
      by: { modality },
      actions: derivedFor(object, relationship, value),
    };
  }
  if (take.through)
    throw new Refused(`${authored.id} leaves no object to select`);
  if (authored.source !== undefined)
    await onlyObject(experience, frame, source, authored.source);
  return {
    by: { modality, materialization: authored.id },
    actions: authored.actions,
  };
}

/** The one object that `locator` finds from the source, as soon as it is there. */
const onlyObject = (
  experience: Experience,
  frame: Frame,
  source: OccurrenceId,
  locator: Id,
): Promise<Selected> =>
  recognized(experience, locator, async (reading) => {
    const [ref, ...more] = await findFrom(reading, frame, source, locator);
    if (ref === undefined || more.length)
      throw new NotRecognized(`${ref ? more.length + 1 : 0} objects, not one`);
    return { ref, ...(await reading.view.describe(ref)) };
  });

/** Performs `action` once. */
async function perform(
  experience: Experience,
  frame: Frame,
  source: OccurrenceId,
  modality: Id,
  { kind, aim, ...action }: Action,
): Promise<Performed> {
  const hand = experience.session.hand(modality);
  if (!aim) {
    await hand.activate();
    return { kind };
  }
  const { ref, role, name } =
    "ref" in aim
      ? aim
      : await onlyObject(experience, frame, source, aim.locator);
  if ("value" in action) {
    await hand.enter(ref, action.value);
    return { kind, role, name, value: action.value };
  }
  await hand[kind as "pointAt" | "activate"](ref);
  return { kind, role, name };
}

type Reached = Readonly<{
  successor: Frame;
  result: Pick<Step, "outcome" | "destination" | "entered">;
}>;

async function nameOf(
  view: View,
  { id, vertex, member }: Stay,
): Promise<Named> {
  const name = member && (await view.describe(member.objects[0]!.ref)).name;
  return { id, vertex, ...(name !== undefined && { name }) };
}

/** `successor`, and what it means for the occurrences of `frame` that the relationship led to `at`. */
async function reachedAt(
  view: View,
  frame: Frame,
  successor: Frame,
  outcome: Step["outcome"],
  at: Stay | Place | Unresolved,
): Promise<Reached> {
  const before = new Set(staysOf(frame).map(({ id }) => id));
  const entered = staysOf(successor).filter(({ id }) => !before.has(id));
  const named = await Promise.all(entered.map((stay) => nameOf(view, stay)));
  const destination = isStay(at)
    ? "id" in at
      ? await nameOf(view, at)
      : named[0]!
    : { unresolved: at.collection };
  return {
    successor,
    result: { outcome, destination, entered: named },
  };
}

/** An invocation is over when what it showed is closed. What it covered may have been there all along. */
async function requireClosed(
  reading: Reading,
  frame: Frame,
  source: OccurrenceId,
  successor: Frame,
): Promise<void> {
  for (const { id, vertex } of closedBy(frame, source, successor))
    if (await isShown(reading, frame, id))
      throw new NotRecognized(`${vertex}, which it closes, is still shown`);
}

/** Recognizes where `take` leads, and establishes the successor there. */
async function reach(
  reading: Reading,
  frame: Frame,
  take: Take,
  goal: Goal,
): Promise<Reached> {
  const { model, view } = reading;
  const { relationship, source, choice } = take;
  if (goal.kind === "exit") {
    const successor = complete(frame, source);
    const { id } = invokerOf(frame, source);
    await requireClosed(reading, frame, source, successor);
    if (!(await isShown(reading, successor, id)))
      throw new NotRecognized(`${id}, which it resumes, is not shown`);
    return reachedAt(view, frame, successor, "resumed", stayOf(successor, id));
  }

  const host = hostOf(model, frame, take)?.id;
  const at =
    relationship.type === "CompositionTransition"
      ? siblingOf(model, frame, take).at
      : undefined;
  const established = at && "id" in at ? at : undefined;
  const place = await recognizeDestination(
    reading,
    await situationOf(reading, frame, host),
    goal,
    { toEntry: toEntryOf(take), choice, established },
  );
  const successor = enter(model, frame, take, place);
  if (successor !== frame || !established) {
    await requireClosed(reading, frame, source, successor);
    return reachedAt(view, frame, successor, "entered", place);
  }
  if (choice && established.member?.collection !== choice.collection)
    throw new NotRecognized("what is inside is retained, so none is chosen");
  return reachedAt(view, frame, successor, "retained", established);
}

/**
 * Performs `act` and looks meanwhile for what may be there only briefly. It is reached when it appears: what was shown
 * before the interaction has to be absent first.
 */
async function appearingDuring<T>(
  experience: Experience,
  act: () => Promise<void>,
  see: (reading: Reading) => Promise<T>,
): Promise<T | undefined> {
  let isActing = true;
  let wasAbsent = "missing" in (await look(experience, see));
  const watch = async () => {
    while (isActing) {
      const result = await look(experience, see);
      if ("missing" in result) wasAbsent = true;
      else if (wasAbsent) return result.seen;
    }
    return undefined;
  };
  const [appeared] = await Promise.all([
    watch(),
    act().finally(() => {
      isActing = false;
    }),
  ]);
  return appeared;
}

/** The Conditions of a choice count as observed because a member that is established by it was found to meet them. */
const metBy = (choice: Choice | undefined): Step["conditions"] =>
  (choice?.conditions ?? []).map((id) => ({ id, standing: "observed" }));

async function takeRelationship(
  experience: Experience,
  frame: Frame,
  take: Take,
): Promise<Realized> {
  const { model } = experience;
  const offer = permittedOffer(model, frame, take);
  const { relationship, source, direction } = offer;
  const { choice } = take;

  const beside =
    relationship.type === "AdjacentTransition"
      ? await neighborOf(experience, frame, offer)
      : undefined;
  const goal: Goal = beside
    ? { kind: "member", member: beside.member }
    : goalOf(model, frame, offer);
  if (choice && !leadsTo(model, offer, goal, choice.collection))
    throw new Refused(`${relationship.id} does not enter ${choice.collection}`);

  const { named, conditions } = await authorize(experience, frame, take);
  const interaction =
    relationship.type === "ApplicationTransition"
      ? undefined
      : await prepare(
          experience,
          frame,
          take,
          beside && { ...beside, ref: beside.member.objects[0]!.ref },
        );

  const performed: Performed[] = [];
  const act = async () => {
    for (const action of interaction?.actions ?? [])
      performed.push(
        await perform(
          experience,
          frame,
          source,
          interaction!.by.modality,
          action,
        ),
      );
  };
  try {
    const see = (reading: Reading) => reach(reading, frame, take, goal);
    let reached: Reached | undefined;
    if (interaction && isTemporary(model, offer, goal))
      reached = await appearingDuring(experience, act, see);
    else await act();
    const { successor, result } =
      reached ?? (await recognized(experience, "The destination", see));
    return {
      successor,
      step: {
        source: named,
        took: relationship.id,
        ...(direction && { direction }),
        conditions: [...conditions, ...metBy(choice)],
        ...(interaction && { interaction: { ...interaction.by, performed } }),
        ...result,
      },
    };
  } catch (cause) {
    throw new Unrealized(relationship.id, performed, cause);
  }
}

async function resolveUnresolved(
  experience: Experience,
  frame: Frame,
  { entry, choice }: Resolve,
): Promise<Realized> {
  const waiting = unresolvedOf(frame).find(({ id }) => id === entry);
  if (!waiting) throw new Refused(`${entry} is not an unresolved entry`);
  if (waiting.collection !== choice.collection)
    throw new Refused(
      `${entry} enters ${waiting.collection}, not ${choice.collection}`,
    );
  const { successor, result } = await recognized(
    experience,
    `The chosen member of ${choice.collection}`,
    async (reading) => {
      const place = await recognizeDestination(
        reading,
        await situationOf(reading, frame, waiting.host),
        { kind: "entry", entry: waiting.entry },
        { choice },
      );
      const successor = resolveEntry(frame, entry, place);
      return reachedAt(reading.view, frame, successor, "entered", place);
    },
  );
  return {
    successor,
    step: { took: waiting.entry, conditions: metBy(choice), ...result },
  };
}

/** Realizes one intent from `frame`. */
export const realize = (
  experience: Experience,
  frame: Frame,
  intent: Take | Resolve,
): Promise<Realized> =>
  "entry" in intent
    ? resolveUnresolved(experience, frame, intent)
    : takeRelationship(experience, frame, intent);
