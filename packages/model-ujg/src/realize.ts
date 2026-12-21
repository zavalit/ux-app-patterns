// Realizes one relationship: authorizes it in the current Frame, performs its interaction, and recognizes what was
// actually reached. A successor Frame exists only when that was observed.
import type { Description, ModalitySelector, Session } from "./executor.ts";
import {
  complete,
  enter,
  entryOf,
  hostOf,
  invokerOf,
  isMemberTransition,
  isSameMember,
  permittedIn,
  resolveEntry,
  stayOf,
  staysOf,
  unresolvedOf,
  type Frame,
  type Member,
  type OccurrenceId,
  type Offer,
  type Place,
  type Unresolved,
} from "./frame.ts";
import {
  authoredFor,
  derivedFor,
  type Action,
  type Authored,
  type Selected,
} from "./interact.ts";
import {
  collectionOf,
  isOf,
  journeyOfEntry,
  nodeOf,
  type Id,
  type Model,
} from "./model.ts";
import {
  affordancesOf,
  describeAll,
  entersCollection,
  evaluate,
  findFrom,
  NotRecognized,
  recognizeDestination,
  recognizeStay,
  situationOf,
  type Affordance,
  type Arrival,
  type Arrived,
  type Choice,
  type Destination,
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
  /** What the destination turned out to be for the occurrences of the Frame. */
  outcome: "entered" | "retained" | "resumed";
  destination: Named | Readonly<{ unresolved: Id }>;
  entered: readonly Named[];
}>;

export type Realized = Readonly<{ successor: Frame; step: Step }>;

/** The intent was not permitted or not determined. The interface was not acted on. */
export class Refused extends Error {
  override name = "Refused";
}

/** The interaction could not be completed, or its destination was not observed. There is no successor. */
export class Unrealized extends Error {
  override name = "Unrealized";
  readonly performed: readonly Performed[];
  constructor(
    message: string,
    performed: readonly Performed[],
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.performed = performed;
  }
}

type Look<T> = Readonly<{ seen: T }> | Readonly<{ missing: NotRecognized }>;

/** One consistent look, or the reason why it did not show what was asked for. */
async function look<T>(
  { model, session }: Experience,
  work: (reading: Reading) => Promise<T>,
): Promise<Look<T>> {
  const deadline = Date.now() + session.timeoutMs;
  do {
    try {
      const read = await session.read(async (view) => ({
        seen: await work({ model, view }),
      }));
      if (read) return read;
    } catch (error) {
      if (error instanceof NotRecognized) return { missing: error };
      throw error;
    }
  } while (Date.now() < deadline);
  throw new Error("The interface kept changing while it was read");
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
      throw new Refused(`${what} was not recognized`, {
        cause: result.missing,
      });
  }
}

function authorizeOffer(
  { model }: Experience,
  frame: Frame,
  take: Take,
): Offer {
  const { relationship, source, direction, choice } = take;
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
  if (choice) {
    const entered = destinationOf(model, frame, permitted);
    const isEntered =
      "member" in entered
        ? entered.member.collection === choice.collection
        : entersCollection(
            model,
            entered.kind === "vertex"
              ? entered.vertex
              : nodeOf(model, entered.entry, "JourneyEntry").state,
            choice.collection,
          );
    if (!isEntered)
      throw new Refused(
        `${relationship.id} does not enter ${choice.collection}`,
      );
  }
  return permitted;
}

async function authorizeCondition(
  experience: Experience,
  frame: Frame,
  { relationship, source, assuming }: Take,
): Promise<Step["conditions"]> {
  if (!("condition" in relationship) || relationship.condition === undefined)
    return [];
  const id = relationship.condition;
  const outcome = await recognized(experience, id, async (reading) =>
    evaluate(reading, id, await situationOf(reading, frame, source)),
  );
  if (outcome === "holds") return [{ id, standing: "observed" }];
  if (outcome === "fails")
    throw new Refused(
      `${id}, which ${relationship.id} requires, does not hold`,
    );
  if (isOf(experience.model.nodes.get(id), "ObservableCondition"))
    throw new Refused(`${id}, which ${relationship.id} requires, is unknown`);
  if (!assuming?.includes(id))
    throw new Refused(
      `${id}, which ${relationship.id} requires, cannot be observed and was not assumed`,
    );
  return [{ id, standing: "assumed" }];
}

type Interaction = Readonly<{
  modality: Id;
  materialization?: Id;
  actions: readonly Action[];
}>;

/** The one object that a derived interaction acts on. */
async function objectOf(
  reading: Reading,
  frame: Frame,
  { through, ...offer }: Take,
): Promise<Selected> {
  const { relationship } = offer;
  if (relationship.type === "AdjacentTransition") {
    const { seen } = await recognizeDestination(
      reading,
      await situationOf(
        reading,
        frame,
        hostOf(reading.model, frame, offer)?.id,
      ),
      destinationOf(reading.model, frame, offer),
      {},
    );
    const ref = seen[0]!;
    return { ref, description: await reading.view.describe(ref) };
  }
  const affordances = await affordancesOf(reading, frame, offer);
  const selected = through?.(affordances);
  const chosen = through
    ? affordances.filter((item) => item === selected)
    : affordances;
  if (!affordances.length)
    throw new NotRecognized(`Nothing offers ${relationship.id}`);
  if (chosen.length !== 1)
    throw new Refused(
      `${relationship.id} is offered by ${affordances.length} objects and not one was selected`,
    );
  const { ref, role, name } = chosen[0]!;
  return {
    ref,
    description: {
      ...(role !== undefined && { role }),
      ...(name !== undefined && { name }),
    },
  };
}

async function prepare(
  experience: Experience,
  frame: Frame,
  take: Take,
): Promise<Interaction> {
  const { model, session } = experience;
  const { relationship, source, value, through } = take;
  const modality = experience.modality.select(session.modalities);
  const authored = authoredFor(model, frame, take, modality, value);
  if (!authored) {
    const object = await recognized(
      experience,
      `What offers ${relationship.id}`,
      (reading) => objectOf(reading, frame, take),
    );
    return { modality, actions: derivedFor(object, relationship, value) };
  }
  if (through) throw new Refused(`${authored.id} leaves no object to select`);
  await verifySource(experience, frame, source, authored);
  return { modality, materialization: authored.id, actions: authored.actions };
}

async function verifySource(
  experience: Experience,
  frame: Frame,
  stay: OccurrenceId,
  { id, source }: Authored,
): Promise<void> {
  if (source === undefined) return;
  const found = await recognized(experience, source, (reading) =>
    findFrom(reading, frame, stay, source),
  );
  if (found.length !== 1)
    throw new Refused(
      `${id} starts at one object, and there are ${found.length}`,
    );
}

/** Performs `action` once, as soon as its one object is there. */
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
  const { ref, description } =
    "ref" in aim
      ? aim
      : await recognized(experience, aim.locator, async (reading) => {
          const refs = await findFrom(reading, frame, source, aim.locator);
          const [ref, ...more] = refs;
          if (ref === undefined || more.length)
            throw new NotRecognized(`It finds ${refs.length} objects, not one`);
          return { ref, description: await reading.view.describe(ref) };
        });
  if ("value" in action) {
    await hand.enter(ref, action.value);
    return { kind, ...description, value: action.value };
  }
  await hand[kind as "pointAt" | "activate"](ref);
  return { kind, ...description };
}

/** One look at where a relationship may have led. */
type Sight = Readonly<{
  successor: Frame;
  /** What was seen there, to tell it from what was seen before. */
  evidence: string;
  /** Whether the destination counts as reached although nothing about it changed. */
  isEstablished: boolean;
  names: ReadonlyMap<string, Description>;
  arrived: Place | Unresolved | Readonly<{ resumed: OccurrenceId }>;
}>;

function destinationOf(
  model: Model,
  frame: Frame,
  { relationship, source, direction }: Offer,
): Destination {
  const { vertex, member } = stayOf(frame, source);
  if (relationship.type === "AdjacentTransition") {
    if (!member || !direction)
      throw new Refused(
        `Unsupported: ${relationship.id} is not between members`,
      );
    return { kind: "neighbor", member, direction };
  }
  if (!("to" in relationship))
    return { kind: "entry", entry: entryOf(relationship) };
  if (member && isMemberTransition(model, relationship))
    return { kind: "other", member };
  if (member && relationship.to === vertex) return { kind: "same", member };
  if (collectionOf(model, relationship.to))
    throw new Refused(
      `Unsupported: ${relationship.id} names a member State without a member`,
    );
  return { kind: "vertex", vertex: relationship.to };
}

/** The member that is established where a CompositionTransition leads. */
function currentAt(
  model: Model,
  frame: Frame,
  offer: Offer,
): Member | undefined {
  if (offer.relationship.type !== "CompositionTransition") return undefined;
  const entered = journeyOfEntry(model, entryOf(offer.relationship));
  const at = hostOf(model, frame, offer)?.children.find(
    ({ journey }) => journey === entered,
  )?.at;
  return at && "id" in at ? at.member : undefined;
}

const describeEvidence = (
  { seen }: Arrived,
  names: ReadonlyMap<string, Description>,
) => JSON.stringify(seen.map((ref) => [ref, names.get(ref)]));

/** Looks at an exit: the invoker has to be there, and what is left has to be told from it. */
async function seeExit(
  reading: Reading,
  frame: Frame,
  source: OccurrenceId,
): Promise<Sight> {
  const successor = complete(frame, source);
  const { id, member } = invokerOf(frame, source);
  const resumed = await recognizeStay(reading, successor, id);
  if (!member && !resumed.length)
    throw new NotRecognized(`${id} is not recognized`);
  const left = await recognizeStay(reading, frame, source);
  const { members } = await situationOf(reading, successor, id);
  return {
    successor,
    arrived: { resumed: id },
    evidence: JSON.stringify(left.flatMap(({ refs }) => refs)),
    isEstablished: false,
    names: await describeAll(
      reading,
      member ? members.at(-1)!.objects.map(({ ref }) => ref) : [],
    ),
  };
}

/** What tells a State from itself once it was re-entered: the relationship's own Condition and controls. */
async function selfEvidence(
  reading: Reading,
  frame: Frame,
  offer: Offer,
): Promise<string> {
  const { relationship, source } = offer;
  const condition = "condition" in relationship && relationship.condition;
  const outcome =
    condition &&
    (await evaluate(
      reading,
      condition,
      await situationOf(reading, frame, source),
    ));
  const controls = await affordancesOf(reading, frame, offer);
  return JSON.stringify([outcome, controls]);
}

async function see(
  reading: Reading,
  frame: Frame,
  offer: Offer,
  choice: Choice | undefined,
): Promise<Sight> {
  const { model, view } = reading;
  const { relationship, source } = offer;
  if (
    "to" in relationship &&
    isOf(model.nodes.get(relationship.to), "JourneyExit")
  )
    return seeExit(reading, frame, source);

  const arrival: Arrival = {
    ...("to" in relationship &&
      "toEntry" in relationship &&
      relationship.toEntry !== undefined && { toEntry: relationship.toEntry }),
    choice,
    current: currentAt(model, frame, offer),
  };
  const destination = destinationOf(model, frame, offer);
  const arrived = await recognizeDestination(
    reading,
    await situationOf(reading, frame, hostOf(model, frame, offer)?.id),
    destination,
    arrival,
  );
  const { place, seen } = arrived;
  const successor = enter(model, frame, offer, place);
  const names = await describeAll(reading, seen);
  const isAgain =
    destination.kind === "same" ||
    (destination.kind === "vertex" &&
      destination.vertex === stayOf(frame, source).vertex);
  return {
    successor,
    arrived: place,
    names,
    evidence:
      describeEvidence(arrived, names) +
      (isAgain ? await selfEvidence(reading, frame, offer) : ""),
    isEstablished:
      successor === frame ||
      (relationship.type === "AdjacentTransition" &&
        (await view.isPointedAt(seen[0]!))) ||
      (relationship.type === "ApplicationTransition" &&
        !(await recognizeStay(reading, frame, source)).length),
  };
}

/**
 * Observes where `act` leads. Looking begins before it and goes on during it, so that a State that lasts only briefly
 * is seen. What was there before counts only when it is seen to change, or once the act is done and claims no change.
 */
async function observe(
  experience: Experience,
  what: string,
  sight: (reading: Reading) => Promise<Sight>,
  act: () => Promise<void>,
  performed: readonly Performed[],
): Promise<Sight> {
  const before = await look(experience, sight);
  let deadline = Infinity;
  const acting = act().then(() => {
    deadline = Date.now() + experience.session.timeoutMs;
  });
  const failed = acting.then(
    () => undefined,
    (cause: unknown) => {
      deadline = 0;
      return { cause };
    },
  );
  for (;;) {
    const isDone = deadline !== Infinity;
    const isLast = Date.now() >= deadline;
    const now = await look(experience, sight);
    const isReached =
      "seen" in now &&
      (!("seen" in before) ||
        before.seen.evidence !== now.seen.evidence ||
        (isDone && now.seen.isEstablished));
    if (!isReached && !isLast) continue;
    const failure = await failed;
    if (failure)
      throw new Unrealized(
        `The interaction for ${what} failed`,
        performed,
        failure,
      );
    if (isReached) return now.seen;
    throw "seen" in now
      ? new Unrealized(
          `The destination of ${what} is recognized as it was before, so nothing shows that it was reached`,
          performed,
        )
      : new Unrealized(
          `The destination of ${what} was not recognized`,
          performed,
          { cause: now.missing },
        );
  }
}

const nameOf = (
  {
    id,
    vertex,
    member,
  }: Readonly<{ id: OccurrenceId; vertex: Id; member?: Member }>,
  names: ReadonlyMap<string, Description>,
): Named => {
  const name = member && names.get(member.objects[0]!.ref)?.name;
  return { id, vertex, ...(name !== undefined && { name }) };
};

/** What changed from `frame` to what was seen, as a record. */
function outcomeOf(
  frame: Frame,
  { successor, names, arrived }: Sight,
): Pick<Step, "outcome" | "destination" | "entered"> {
  const before = new Set(staysOf(frame).map(({ id }) => id));
  const entered = staysOf(successor)
    .filter(({ id }) => !before.has(id))
    .map((stay) => nameOf(stay, names));
  if ("resumed" in arrived)
    return {
      outcome: "resumed",
      destination: nameOf(stayOf(successor, arrived.resumed), names),
      entered,
    };
  if (!("vertex" in arrived))
    return {
      outcome: "entered",
      destination: { unresolved: arrived.collection },
      entered,
    };
  if (successor !== frame)
    return { outcome: "entered", destination: entered[0]!, entered };
  const same = staysOf(frame).find(
    ({ vertex, member }) =>
      vertex === arrived.vertex && isSameMember(member, arrived.member),
  )!;
  return { outcome: "retained", destination: nameOf(same, names), entered };
}

async function describeSource(
  experience: Experience,
  frame: Frame,
  source: OccurrenceId,
): Promise<Named> {
  const stay = stayOf(frame, source);
  return recognized(experience, `The source ${source}`, async (reading) => {
    const { members } = await situationOf(reading, frame, source);
    const refs = stay.member
      ? members.at(-1)!.objects.map(({ ref }) => ref)
      : [];
    if (!stay.member && !(await recognizeStay(reading, frame, source)).length)
      throw new NotRecognized(`${stay.vertex} is not recognized`);
    const names = await describeAll(reading, refs);
    const name = refs[0] && names.get(refs[0])?.name;
    return {
      id: source,
      vertex: stay.vertex,
      ...(name !== undefined && { name }),
    };
  });
}

async function takeRelationship(
  experience: Experience,
  frame: Frame,
  take: Take,
): Promise<Realized> {
  const offer = authorizeOffer(experience, frame, take);
  const { relationship, source, direction } = offer;
  const isApplication = relationship.type === "ApplicationTransition";
  // The application may have left the source of its own transition already.
  const named = isApplication
    ? { id: source, vertex: stayOf(frame, source).vertex }
    : await describeSource(experience, frame, source);
  const conditions = await authorizeCondition(experience, frame, take);
  const interaction = isApplication
    ? undefined
    : await prepare(experience, frame, take);

  const performed: Performed[] = [];
  const act = async (action: Action | undefined) => {
    if (!action || !interaction) return;
    const { modality } = interaction;
    performed.push(await perform(experience, frame, source, modality, action));
  };
  const actions = interaction?.actions ?? [];
  try {
    for (const action of actions.slice(0, -1)) await act(action);
  } catch (cause) {
    throw new Unrealized(
      `The interaction for ${relationship.id} failed`,
      performed,
      { cause },
    );
  }
  const sight = await observe(
    experience,
    relationship.id,
    (reading) => see(reading, frame, offer, take.choice),
    () => act(actions.at(-1)),
    performed,
  );
  return {
    successor: sight.successor,
    step: {
      source: named,
      took: relationship.id,
      ...(direction && { direction }),
      conditions,
      ...(interaction && {
        interaction: {
          modality: interaction.modality,
          ...(interaction.materialization !== undefined && {
            materialization: interaction.materialization,
          }),
          performed,
        },
      }),
      ...outcomeOf(frame, sight),
    },
  };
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
  const sight = await recognized(
    experience,
    `The chosen member of ${choice.collection}`,
    async (reading): Promise<Sight> => {
      const { place, seen } = await recognizeDestination(
        reading,
        await situationOf(reading, frame, waiting.host),
        { kind: "entry", entry: waiting.entry },
        { choice },
      );
      if (!("vertex" in place))
        throw new NotRecognized("No member was established");
      return {
        successor: resolveEntry(frame, entry, place),
        arrived: place,
        evidence: "",
        isEstablished: true,
        names: await describeAll(reading, seen),
      };
    },
  );
  return {
    successor: sight.successor,
    step: {
      took: waiting.entry,
      conditions: (choice.conditions ?? []).map((id) => ({
        id,
        standing: "observed",
      })),
      ...outcomeOf(frame, sight),
    },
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
