import type { Description } from "@ux-app-patterns/execution-model";
import {
  hasInvocation,
  isStay,
  permittedIn,
  unresolvedOf,
  type Frame,
  type OccurrenceId,
  type Offer,
  type UnresolvedEntry,
} from "./frame.ts";
import { enters, type Id } from "./model.ts";
import {
  describeStay,
  evaluate,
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

export type Complete = Readonly<{ kind: "complete"; completed: string }>;
export type Intent = Take | Resolve | Complete;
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
      recognized(experience, id, (reading) => describeStay(reading, frame, id)),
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
  let stepIndex = 0;
  for (;;) {
    const intent = await resolver.select(situate(experience, frame));
    if (intent.kind === "complete") {
      if (hasInvocation(frame))
        throw new Error("Invocation still active on completion");
      return intent.completed;
    }
    const { successor, step } = await realize(
      experience,
      frame,
      intent,
      stepIndex++,
    );
    await record(step);
    frame = successor;
  }
}
