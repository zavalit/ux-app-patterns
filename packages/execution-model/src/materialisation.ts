// Pure data contract for a saved, model-free execution artifact. Replay lives in @ux-app-patterns/runner.
import type { CheckResult, DeclaredCheck } from "./checks.ts";
import type { Id } from "./core.ts";
import type { PerformedAction, PhysicalStep } from "./executor.ts";
import type { Expectation } from "./observation.ts";

export type RecordedInteraction = Readonly<{
  inputMode: Id;
  steps: readonly PhysicalStep[];
}>;

export type RelationshipMaterialisation = Readonly<{
  relationship: Id;
  source?: Id;
  destination: Id;
  direction?: "forward" | "backward";
  before: readonly Expectation[];
  interaction?: RecordedInteraction;
  fallback?: RecordedInteraction;
  after: readonly Expectation[];
  temporary?: true;
  assumed?: readonly Id[];
  effect?: Readonly<{ id: Id }> &
    (
      | Readonly<{ standing: "verified"; expectations: readonly Expectation[] }>
      | Readonly<{ standing: "unverified" }>
    );
}>;

export type Materialisation = Readonly<{
  version: 4;
  entry: Id;
  inputMode: Id;
  opening: readonly Expectation[];
  relationships: readonly RelationshipMaterialisation[];
  checks?: readonly DeclaredCheck[];
}>;

export type CanonicalFailure = Readonly<{
  stepIndex: number;
  relationship: Id;
  message: string;
}>;

/** One relationship that was taken, live or on replay: what was done, and what was found there. */
export type TakenStep = Readonly<{
  relationship: Id;
  performed: readonly PerformedAction[];
  canonicalFailure?: CanonicalFailure;
  checks?: readonly CheckResult[];
}>;

export type MaterialisationResult = Readonly<{
  unverified: readonly Id[];
  assumed: readonly Id[];
  checks: readonly CheckResult[];
  canonicalFailures: readonly CanonicalFailure[];
}>;

/** The relationship in progress when execution failed, preserving actions already performed. */
export type FailedStep = Readonly<{
  stepIndex: number;
  relationship: Id;
  performed: readonly PerformedAction[];
  canonicalFailure?: CanonicalFailure;
}>;

/** Semantic result of replaying a saved Materialisation; preserves taken steps and failed step actions. */
export type MaterialisationOutcome =
  | Readonly<{
      kind: "completed";
      steps: readonly TakenStep[];
      result: MaterialisationResult;
    }>
  | Readonly<{
      kind: "failed";
      steps: readonly TakenStep[];
      failedStep?: FailedStep;
      error: Error;
    }>;
