import type { Description } from "./executor.ts";
import {
  hasInvocation,
  isStay,
  permittedIn,
  stayOf,
  unresolvedOf,
  type Frame,
  type OccurrenceId,
  type Offer,
  type UnresolvedEntry,
} from "./frame.ts";
import { enters, type Id } from "./model.ts";
import {
  evaluate,
  matches,
  NotRecognized,
  observeMembers,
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
export { open } from "./realize.ts";

export type Intent = Take | Resolve | Readonly<{ completed: string }>;
export type Situation = Readonly<{
  frame: Frame;
  permitted: readonly Offer[];
  unresolved: readonly UnresolvedEntry[];
  members(collection: Id): Promise<readonly Observed[]>;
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
  return {
    frame,
    permitted: permittedIn(model, frame),
    unresolved: unresolvedOf(frame),
    members(collection) {
      const [found, ...more] = frame.items.filter((item) =>
        isStay(item)
          ? enters(model, collection, item.vertex)
          : item.collection === collection,
      );
      if (!found || more.length)
        throw new Error(`${collection} is not current exactly once`);
      return recognized(experience, collection, async (reading) =>
        observeMembers(
          reading,
          await situationOf(
            reading,
            frame,
            found.invocation ? undefined : found.parent,
          ),
          collection,
          isStay(found) ? found.member : undefined,
        ),
      );
    },
    describe: (id) =>
      recognized(experience, id, async (reading) => {
        const { scope } = await situationOf(reading, frame, id);
        const recognized = await matches(
          reading,
          stayOf(frame, id).vertex,
          scope,
        );
        if (!recognized.length) throw new NotRecognized(`${id} is not shown`);
        return Promise.all(
          recognized.flatMap(({ binding, refs }) =>
            refs.map(async (ref) => ({
              binding: binding.id,
              ...(await reading.view.describe(ref)),
            })),
          ),
        );
      }),
    evaluate: (condition, id) =>
      recognized(experience, condition, async (reading) =>
        evaluate(reading, condition, await situationOf(reading, frame, id)),
      ),
  };
}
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
      if (hasInvocation(frame))
        throw new Error("Invocation still active on completion");
      return intent.completed;
    }
    const { successor, step } = await realize(experience, frame, intent);
    await record(step);
    frame = successor;
  }
}
