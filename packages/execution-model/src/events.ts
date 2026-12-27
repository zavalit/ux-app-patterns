// What a run tells about itself: data only, in the order in which it happens. Nothing here is judged.
import type { CheckResult, DeclaredCheck } from "./checks.ts";
import type { Id } from "./core.ts";
import type { PerformedAction } from "./executor.ts";
import type {
  CanonicalFailure,
  MaterialisationResult,
  MaterialiserRole,
  RelationshipMaterialisation,
} from "./materialisation.ts";

/** One relationship on the path of a run, and from where it is taken. */
export type StepRef = Readonly<{ index: number }> &
  Pick<RelationshipMaterialisation, "relationship" | "source" | "direction">;

/** One route by which a step was tried, with all that was performed, also where it did not get through. */
export type Attempt = Readonly<{
  route: MaterialiserRole;
  performed: readonly PerformedAction[];
  failed?: string;
}>;

/** How a step was taken. Without an attempt nothing had to be performed for it. */
export type Taken = Pick<
  RelationshipMaterialisation,
  "destination" | "assumed"
> &
  Readonly<{
    attempts: readonly Attempt[];
    effect?: Readonly<{ id: Id; standing: "verified" | "unverified" }>;
    /** The step as its model reads it out to a person. A replay has no model. */
    trace?: string;
  }>;

/**
 * How far a step came that was not taken. `offer`: it was not there to be taken, so nothing was performed.
 * `perform`: what had to be performed could not be. `arrive`: that was done, but the destination was not recognized.
 */
export type StepFailure = Readonly<{
  phase: "offer" | "perform" | "arrive";
  attempts: readonly Attempt[];
  reason: string;
}>;

export type RunEvent =
  | Readonly<{ kind: "step-started"; step: StepRef }>
  | (Readonly<{ kind: "step-taken"; step: StepRef }> & Taken)
  | (Readonly<{ kind: "step-failed"; step: StepRef }> & StepFailure)
  | Readonly<{ kind: "checked"; check: DeclaredCheck; result: CheckResult }>;

/** Hears a run and cannot answer. It never throws and the run does not wait for it, so it changes nothing that is observed. */
export type Emit = (event: RunEvent) => void;

/** Why the canonical route did not take a step that the fallback then took. */
export function canonicalFailureOf({
  step,
  attempts,
}: Extract<RunEvent, { kind: "step-taken" }>): CanonicalFailure | undefined {
  const message = attempts.find(({ route }) => route === "canonical")?.failed;
  return message === undefined
    ? undefined
    : { stepIndex: step.index, relationship: step.relationship, message };
}

/** The result of a path, made from nothing but what was told about it. */
export function resultOf(events: readonly RunEvent[]): MaterialisationResult {
  const taken = events.filter((event) => event.kind === "step-taken");
  return {
    unverified: taken.flatMap(({ effect }) =>
      effect?.standing === "unverified" ? [effect.id] : [],
    ),
    assumed: taken.flatMap(({ assumed = [] }) => assumed),
    checks: events.flatMap((event) =>
      event.kind === "checked" ? [event.result] : [],
    ),
    canonicalFailures: taken.flatMap(
      (event) => canonicalFailureOf(event) ?? [],
    ),
  };
}
