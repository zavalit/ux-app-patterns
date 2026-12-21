// The one operation of a resolution: what a resolver selected is authorized, carried out, and its actual destination
// recognized. The successor Frame exists only if that destination was seen.
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import type { ModalitySelector, Selection, Session } from "./components.ts";
import {
  complete,
  destinationOf,
  difference,
  enter,
  establish,
  isArriving,
  offersOf,
  type Destination,
  type Frame,
  type Offer,
} from "./frame.ts";
import { Unsettled } from "./locator.ts";
import { materialize, type Action } from "./materialization.ts";
import type { Id, Model } from "./model.ts";
import {
  isPresent,
  isShown,
  observeCondition,
  recognizeCandidate,
  recognizeDestination,
  recognizeNeighbor,
  targetsOf,
  type Candidate,
  type Reading,
  type RecognizedMember,
} from "./observation.ts";

/** One action that was performed, and what its object was like. */
export type Performed = Readonly<{
  kind: Action["kind"];
  role?: string;
  name?: string;
}>;

export type Interaction = Readonly<{
  modality: Id;
  /** The authored materialization; absent when it was derived. */
  materialization?: Id;
  performed: readonly Performed[];
}>;

type Standing = Readonly<{ id: Id; standing: "observed" | "assumed" }>;
type Between = Readonly<{
  before: Frame;
  after: Frame;
  conditions: readonly Standing[];
}>;

/** A realized relationship. The interaction is absent when the application took the movement. */
export type Taken = Between & Offer & Readonly<{ interaction?: Interaction }>;

/** A member that was established where an entry had arrived at its collection. */
export type Established = Between & Readonly<{ established: Candidate }>;

/** The path is the list of these. */
export type Step = Taken | Established;

/** The selection was not carried out: nothing was done to the application. */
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
  { model, session }: Pick<Experience, "model" | "session">,
  what: string,
  read: (reading: Reading) => Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + session.timeoutMs;
  const seen = await settled(
    () => session.read((view) => read({ model, view })),
    () => Date.now() >= deadline,
  );
  if (seen === undefined) throw new Unestablished(`${what} was not recognized`);
  return seen;
}

/** The member that `offer`, an AdjacentTransition, enters; nothing where the presented order ends. */
export async function neighborOf(
  experience: Pick<Experience, "model" | "session">,
  frame: Frame,
  offer: Offer,
): Promise<RecognizedMember | undefined> {
  const { neighbor } = await recognized(
    experience,
    `What is beside ${offer.source}`,
    async (reading) => ({
      neighbor: await recognizeNeighbor(reading, frame, offer),
    }),
  );
  return neighbor;
}

async function authorize(
  experience: Experience,
  frame: Frame,
  { relationship, source, direction, assuming = [] }: Selection,
): Promise<readonly Standing[]> {
  const offered = offersOf(experience.model, frame).some(
    (offer) =>
      offer.relationship === relationship &&
      offer.source === source &&
      offer.direction === direction,
  );
  if (!offered)
    throw new Refused(`The Graph does not offer ${relationship.id} here`);
  if (!("condition" in relationship) || relationship.condition === undefined)
    return [];
  const id = relationship.condition;
  const { holds } = await recognized(experience, id, async (reading) => ({
    holds: await observeCondition(reading, frame, source, id),
  }));
  if (holds === false)
    throw new Refused(`${id}, required by ${relationship.id}, does not hold`);
  if (holds) return [{ id, standing: "observed" }];
  if (!assuming.includes(id))
    throw new Refused(
      `${id}, required by ${relationship.id}, cannot be observed and was not stated as an assumption`,
    );
  return [{ id, standing: "assumed" }];
}

/** Where a selection leads and what is to be done for it, all of it known before anything is done. */
type Prepared = Readonly<{
  destination: Destination;
  modality?: Id;
  materialization?: Id;
  actions: readonly Action[];
}>;

async function prepare(
  experience: Experience,
  frame: Frame,
  { through, value, ...offer }: Selection,
): Promise<Prepared> {
  const { model, session } = experience;
  const { relationship, source } = offer;
  if (relationship.type === "ApplicationTransition")
    return { destination: destinationOf(model, frame, offer), actions: [] };
  const neighbor =
    relationship.type === "AdjacentTransition"
      ? await neighborOf(experience, frame, offer)
      : undefined;
  if (relationship.type === "AdjacentTransition" && !neighbor)
    throw new Refused(`Nothing is ${offer.direction} of ${source}`);

  const modality = experience.modality.select(session.modalities);
  const how = materialize(model, frame, offer, modality, {
    ...(through && { through }),
    ...(value !== undefined && { value }),
    ...(neighbor && { neighbor }),
  });
  const [first] = how?.actions ?? [];
  if (!how || !first?.aim)
    throw new Refused(`Nothing says how ${relationship.id} is taken`);
  for (const aim of [how.source, first.aim]) {
    if (!aim) continue;
    const count = await recognized(
      experience,
      `What gives ${relationship.id}`,
      async (reading) => (await targetsOf(reading, frame, offer, aim)).length,
    );
    if (count !== 1)
      throw new Refused(
        `${relationship.id} needs one object to act on, and ${count} are recognized`,
      );
  }
  return {
    destination: neighbor
      ? { vertex: neighbor.state, member: neighbor.member }
      : destinationOf(model, frame, offer),
    modality,
    ...(how.id !== undefined && { materialization: how.id }),
    actions: how.actions,
  };
}

/** Performs `action` once, as soon as its object is recognized. */
async function perform(
  { model, session }: Experience,
  frame: Frame,
  offer: Offer,
  modality: Id,
  action: Action,
): Promise<Performed> {
  const deadline = Date.now() + session.timeoutMs;
  while (Date.now() < deadline) {
    const performed = await sample(() =>
      session.interact(modality, async (hand) => {
        const { kind, aim } = action;
        if (!aim) {
          await hand.activate();
          return { kind };
        }
        const reading = { model, view: hand };
        const [target, ...more] = await targetsOf(reading, frame, offer, aim);
        if (!target || more.length) return undefined;
        const observed = await hand.describe(target);
        if (kind === "enter") await hand.enter(target, action.value);
        else await hand[kind](target);
        return { kind, ...observed };
      }),
    );
    if (performed) return performed;
    await setImmediate();
  }
  throw new Error(`There is not one object to ${action.kind}`);
}

/** The successor of `frame` if the page shows it now. */
async function recognizeSuccessor(
  reading: Reading,
  frame: Frame,
  offer: Offer,
  destination: Destination,
): Promise<Frame | undefined> {
  let successor: Frame;
  if ("exit" in destination) successor = complete(frame, offer);
  else {
    const place = await recognizeDestination(
      reading,
      frame,
      offer,
      destination,
    );
    if (!place) return undefined;
    successor = enter(reading.model, frame, offer, place);
  }
  const { resumed, dismissed } = difference(frame, successor);
  for (const stay of dismissed)
    if (await isShown(reading, stay)) return undefined;
  for (const { id } of resumed)
    if (!(await isPresent(reading, successor, id))) return undefined;
  return successor;
}

/**
 * The successor that `act` leads to. Sampling goes on during the act, so that a short-lived destination is seen; one
 * that was there before it counts only once the act is done.
 */
async function observeSuccessor(
  { model, session }: Experience,
  what: string,
  recognize: (reading: Reading) => Promise<Frame | undefined>,
  act: () => Promise<void>,
): Promise<Frame> {
  const read = () => session.read((view) => recognize({ model, view }));
  const already = await sample(read);
  let performing = true;
  let deadline = Infinity;
  const performed = act().then(
    () => {
      performing = false;
      deadline = Date.now() + session.timeoutMs;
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
  if (interacted.status === "rejected") throw interacted.reason;
  if (observed.status === "rejected") throw observed.reason;
  if (!observed.value)
    throw new Unestablished(`The destination of ${what} was not recognized`);
  return observed.value;
}

async function take(
  experience: Experience,
  frame: Frame,
  selection: Selection,
): Promise<Taken> {
  const { relationship, source, direction } = selection;
  const offer: Offer = {
    relationship,
    source,
    ...(direction && { direction }),
  };
  const conditions = await authorize(experience, frame, selection);
  const { destination, modality, materialization, actions } = await prepare(
    experience,
    frame,
    selection,
  );
  const performed: Performed[] = [];
  const act = async (action: Action | undefined) => {
    if (!action || modality === undefined) return;
    try {
      performed.push(await perform(experience, frame, offer, modality, action));
    } catch (cause) {
      throw new Unestablished(
        `The interaction for ${relationship.id} did not finish`,
        { cause },
      );
    }
  };
  for (const action of actions.slice(0, -1)) await act(action);
  const after = await observeSuccessor(
    experience,
    relationship.id,
    (reading) => recognizeSuccessor(reading, frame, offer, destination),
    () => act(actions.at(-1)),
  );
  return {
    ...offer,
    before: frame,
    after,
    conditions,
    ...(modality !== undefined && {
      interaction: {
        modality,
        performed,
        ...(materialization !== undefined && { materialization }),
      },
    }),
  };
}

async function settle(
  experience: Experience,
  frame: Frame,
  candidate: Candidate,
): Promise<Established> {
  const { occurrence, state, conditions } = candidate;
  if (!isArriving(frame, occurrence))
    throw new Refused(
      `${occurrence} is not arriving, so another member takes a relationship`,
    );
  const after = await recognized(
    experience,
    `The selected member at ${state}`,
    async (reading) => {
      const place = await recognizeCandidate(reading, frame, candidate);
      return place && establish(frame, occurrence, place);
    },
  );
  return {
    established: candidate,
    before: frame,
    after,
    conditions: conditions.map((id) => ({ id, standing: "observed" })),
  };
}

/** Carries out `selection` from `frame`. */
export const realize = (
  experience: Experience,
  frame: Frame,
  selection: Selection | Candidate,
): Promise<Step> =>
  "relationship" in selection
    ? take(experience, frame, selection)
    : settle(experience, frame, selection);
