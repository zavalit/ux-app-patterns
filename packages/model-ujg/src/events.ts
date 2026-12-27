// Tells the steps of the live loop as model-free run events. The loop itself, and what recognizes a page, know of none.
import {
  assertNever,
  takeStep,
  type Emit,
  type StepRef,
  type Taken,
} from "@ux-app-patterns/execution-model";
import type { Frame, OccurrenceId } from "./frame.ts";
import {
  destinationId,
  realize,
  type Resolve,
  type Step,
  type Take,
} from "./realize.ts";
import { traceOf } from "./trace.ts";

/** What `intent` is about, also where it turns out that it cannot be taken. */
function stepOf(frame: Frame, intent: Take | Resolve, index: number): StepRef {
  const at = (id: OccurrenceId) => frame.items.find((item) => item.id === id);
  switch (intent.kind) {
    case "take": {
      const { relationship, direction } = intent;
      const source = at(intent.source);
      return {
        index,
        relationship: relationship.id,
        ...(source?.kind === "stay" && { source: source.vertex }),
        ...(direction && { direction }),
      };
    }
    case "resolve": {
      const waiting = at(intent.entry);
      return {
        index,
        relationship:
          waiting?.kind === "unresolved"
            ? waiting.entry
            : intent.choice.collection,
      };
    }
    default:
      return assertNever(intent, "Unexpected intent");
  }
}

function takenOf(step: Step): Taken {
  const { destination, conditions, effect, interaction } = step;
  const assumed = conditions.flatMap(({ id, standing }) =>
    standing === "assumed" ? [id] : [],
  );
  return {
    destination: destinationId(destination),
    attempts: interaction?.attempts ?? [],
    ...(assumed.length && { assumed }),
    ...(effect && { effect }),
    trace: traceOf(step),
  };
}

/** `realize`, telling `emit` how each step goes. */
export const telling =
  (emit: Emit): typeof realize =>
  (experience, frame, intent, stepIndex = 0) =>
    takeStep(
      emit,
      stepOf(frame, intent, stepIndex),
      () => realize(experience, frame, intent, stepIndex),
      ({ step }) => takenOf(step),
    );
