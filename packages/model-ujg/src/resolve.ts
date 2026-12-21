// Leads one experience: a resolver selects the next intent from the current Frame, and realization answers with the
// successor. Only the Frame is carried from one relationship to the next.
import type { Description } from "./executor.ts";
import {
  isRetained,
  journeysOf,
  openFrame,
  permittedIn,
  unresolvedOf,
  type Frame,
  type OccurrenceId,
  type Offer,
  type UnresolvedEntry,
} from "./frame.ts";
import { defaultEntryOf, nodeOf, type Id } from "./model.ts";
import {
  alone,
  describeAll,
  evaluate,
  NotRecognized,
  observeMembers,
  recognizeDestination,
  recognizeStay,
  situationOf,
  type Observed,
  type Outcome,
} from "./observe.ts";
import {
  realize,
  recognized,
  type Experience,
  type Resolve,
  type Step,
  type Take,
} from "./realize.ts";

export type Intent = Take | Resolve | Readonly<{ completed: string }>;

/** What a resolver can base its selection on. Everything it can ask for concerns the current Frame only. */
export type Situation = Readonly<{
  frame: Frame;
  permitted: readonly Offer[];
  unresolved: readonly UnresolvedEntry[];
  /** The members that the current occurrence of `collection` shows. */
  members(collection: Id): Promise<readonly Observed[]>;
  /** What is recognized of a current stay, by the binding that recognized it. */
  describe(
    stay: OccurrenceId,
  ): Promise<readonly (Description & Readonly<{ binding: Id }>)[]>;
  evaluate(condition: Id, stay: OccurrenceId): Promise<Outcome>;
}>;

export interface Resolver {
  select(situation: Situation): Promise<Intent>;
}

function situate(experience: Experience, frame: Frame): Situation {
  const { model } = experience;
  const unresolved = unresolvedOf(frame);
  return {
    frame,
    permitted: permittedIn(model, frame),
    unresolved,
    members(collection) {
      const { memberState, emptyState } = nodeOf(
        model,
        collection,
        "StateCollection",
      );
      const [found, ...more] = journeysOf(frame).filter(
        ({ journey: { at } }) =>
          "id" in at
            ? [...memberState, emptyState].includes(at.vertex)
            : at.collection === collection,
      );
      if (!found || more.length)
        throw new Error(`${collection} is not current exactly once`);
      const { at } = found.journey;
      return recognized(experience, collection, async (reading) =>
        observeMembers(
          reading,
          await situationOf(reading, frame, found.host),
          collection,
          "id" in at ? at.member : undefined,
        ),
      );
    },
    describe: (stay) =>
      recognized(experience, stay, async (reading) => {
        const found = await recognizeStay(reading, frame, stay);
        if (!found.length) throw new NotRecognized(`${stay} is not recognized`);
        const names = await describeAll(
          reading,
          found.flatMap(({ refs }) => refs),
        );
        return found.flatMap(({ binding, refs }) =>
          refs.map((ref) => ({ binding: binding.id, ...names.get(ref) })),
        );
      }),
    evaluate: (condition, stay) =>
      recognized(experience, condition, async (reading) =>
        evaluate(reading, condition, await situationOf(reading, frame, stay)),
      ),
  };
}

/** The Frame that the default entry of `journey` establishes in an interface that was just opened. */
export async function open(
  experience: Experience,
  journey: Id,
): Promise<Frame> {
  const entry = defaultEntryOf(experience.model, journey);
  const { place } = await recognized(experience, entry, (reading) =>
    recognizeDestination(reading, alone, { kind: "entry", entry }, {}),
  );
  return openFrame(journey, place);
}

/** Realizes what `resolver` selects until it completes. `record` receives every step and gives nothing back. */
export async function resolve(
  experience: Experience,
  resolver: Resolver,
  opened: Frame,
  record: (step: Step) => void | Promise<void>,
): Promise<string> {
  let frame = opened;
  for (;;) {
    const intent = await resolver.select(situate(experience, frame));
    if ("completed" in intent) {
      if (isRetained(frame.root.at))
        throw new Error("An invocation is still active on completion");
      return intent.completed;
    }
    const { successor, step } = await realize(experience, frame, intent);
    await record(step);
    frame = successor;
  }
}
