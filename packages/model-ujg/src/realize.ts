// The one operation of a materialisation: a relationship the Graph offers is authorized, taken through a modality, and
// its actual destination recognized. The successor Frame exists only if that destination was seen.
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import type { ModalitySelector, Selection, Session } from "./components.ts";
import {
  complete,
  destinationOf,
  difference,
  enter,
  offersOf,
  sameMember,
  type Frame,
  type Offer,
  type RecognizedObject,
} from "./frame.ts";
import type { Id, Model } from "./model.ts";
import {
  isPresent,
  observeCondition,
  queriesFor,
  recognizeAffordances,
  recognizeDestination,
  Unsettled,
} from "./observation.ts";

export type Interaction = Readonly<{
  modality: Id;
  through: RecognizedObject;
  value?: string;
}>;

/** One realized relationship. The path is the list of these. */
export type Step = Offer &
  Readonly<{
    before: Frame;
    after: Frame;
    /** Absent when the application took the movement. */
    interaction?: Interaction;
    condition?: Readonly<{ id: Id; standing: "observed" | "assumed" }>;
  }>;

/** The relationship was not taken: nothing was done to the application. */
export class Refused extends Error {
  override name = "Refused";
}

/** The application was acted on or awaited, and where it is now is not known. Nothing may continue from here. */
export class Unestablished extends Error {
  override name = "Unestablished";
}

export type Experience = Readonly<{
  model: Model;
  session: Session;
  modality: ModalitySelector;
}>;

async function authorize(
  { model, session }: Experience,
  frame: Frame,
  { relationship, source, assuming = [] }: Selection,
): Promise<Pick<Step, "condition">> {
  const offered = offersOf(model, frame).some(
    (offer) => offer.relationship === relationship && offer.source === source,
  );
  if (!offered)
    throw new Refused(`The Graph does not offer ${relationship.id} here`);
  if (!("condition" in relationship) || relationship.condition === undefined)
    return {};
  const id = relationship.condition;
  const holds = await observeCondition(model, session.page, frame, source, id);
  if (holds === false)
    throw new Refused(`${id}, required by ${relationship.id}, does not hold`);
  if (holds) return { condition: { id, standing: "observed" } };
  if (!assuming.includes(id))
    throw new Refused(
      `${id}, required by ${relationship.id}, cannot be observed and was not stated as an assumption`,
    );
  return { condition: { id, standing: "assumed" } };
}

async function prepare(
  { model, session, modality }: Experience,
  frame: Frame,
  { relationship, source, through, value }: Selection,
): Promise<Interaction | undefined> {
  if (relationship.type === "ApplicationTransition") return undefined;
  const affordances = await recognized(
    session,
    `What gives ${relationship.id}`,
    () =>
      recognizeAffordances(model, session.page, frame, {
        relationship,
        source,
      }),
  );
  const [object, ...more] = through
    ? affordances.filter((item) => isDeepStrictEqual(item, through))
    : affordances;
  if (!object || more.length)
    throw new Refused(
      `${relationship.id} needs one object to act on, and ${more.length + (object ? 1 : 0)} are recognized`,
    );
  return {
    modality: modality.select(session.modalities),
    through: object,
    ...(value === undefined ? {} : { value }),
  };
}

/** The successor of `frame` if the page shows it now: what is entered or resumed is there, and what is left is not. */
async function recognizeSuccessor(
  { model, session: { page } }: Experience,
  frame: Frame,
  offer: Offer,
): Promise<Frame | undefined> {
  const destination = destinationOf(model, frame, offer);
  let successor: Frame;
  if ("exit" in destination) successor = complete(frame, offer);
  else {
    const place = await recognizeDestination(
      model,
      page,
      frame,
      offer,
      destination,
    );
    if (!place) return undefined;
    successor = enter(model, frame, offer, place);
  }
  const { entered, left, resumed } = difference(frame, successor);
  for (const { id } of resumed)
    if (!(await isPresent(model, page, successor, id))) return undefined;
  for (const { id, vertex, member } of left) {
    const again = entered.some(
      (stay) => stay.vertex === vertex && sameMember(stay.member, member),
    );
    const unresolved = model.nodes.get(vertex)?.type === "StateCollection";
    if (!again && !unresolved && (await isPresent(model, page, frame, id)))
      return undefined;
  }
  return successor;
}

/** What `read` gives, or nothing when the page changed meanwhile. */
async function sample<T>(
  read: () => Promise<T | undefined>,
): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Unsettled) return undefined;
    throw error;
  }
}

/** What two samples in a row agree on, or nothing when `expired` comes first. */
async function settled<T>(
  read: () => Promise<T | undefined>,
  expired: () => boolean,
): Promise<T | undefined> {
  let previous: T | undefined;
  while (!expired()) {
    const seen = await sample(read);
    if (seen !== undefined && isDeepStrictEqual(seen, previous)) return seen;
    previous = seen;
    // A page may answer without any I/O. The interaction and the clock have to get their turn all the same.
    await setImmediate();
  }
  return undefined;
}

/** What the page shows once it is settled. Reading changes nothing, so it may be repeated. */
export async function recognized<T>(
  { timeoutMs }: Session,
  what: string,
  read: () => Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const seen = await settled(read, () => Date.now() >= deadline);
  if (seen === undefined) throw new Unestablished(`${what} was not recognized`);
  return seen;
}

/**
 * The successor that `interaction` leads to. Sampling goes on during the interaction, so that a short-lived destination
 * is seen; one that was there before it counts only once the interaction is done.
 */
async function observeSuccessor(
  experience: Experience,
  frame: Frame,
  offer: Offer,
  interaction: () => Promise<void>,
): Promise<Frame> {
  const { id } = offer.relationship;
  const read = () => recognizeSuccessor(experience, frame, offer);
  const already = await sample(read);
  let performing = true;
  let deadline = Infinity;
  const performed = interaction().then(
    () => {
      performing = false;
      deadline = Date.now() + experience.session.timeoutMs;
    },
    (error: unknown) => {
      deadline = 0;
      throw error;
    },
  );
  const [observed, interacted] = await Promise.allSettled([
    settled(
      async () => (performing && already ? undefined : read()),
      () => Date.now() >= deadline,
    ),
    performed,
  ]);
  if (interacted.status === "rejected")
    throw new Unestablished(`The interaction for ${id} did not finish`, {
      cause: interacted.reason,
    });
  if (observed.status === "rejected") throw observed.reason;
  if (!observed.value)
    throw new Unestablished(`The destination of ${id} was not recognized`);
  return observed.value;
}

/** Realizes `selection` from `frame`. */
export async function realize(
  experience: Experience,
  frame: Frame,
  selection: Selection,
): Promise<Step> {
  const { model, session } = experience;
  const { relationship, source, value } = selection;
  const authorized = await authorize(experience, frame, selection);
  const interaction = await prepare(experience, frame, selection);
  const after = await observeSuccessor(
    experience,
    frame,
    selection,
    async () => {
      if (interaction)
        await session.perform(
          interaction.modality,
          queriesFor(model, frame, source, interaction.through),
          value,
        );
    },
  );
  return {
    relationship,
    source,
    before: frame,
    after,
    ...authorized,
    ...(interaction && { interaction }),
  };
}
