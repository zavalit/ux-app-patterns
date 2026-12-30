// What a model offers the host: journeys prepared to run in a session.
import type { Id } from "./core.ts";
import type { EffectVerification } from "./effects.ts";
import type {
  ArtifactDirectory,
  ContinuationGate,
  InteractionStrategy,
  Session,
  TargetTracking,
  TransitionValue,
} from "./executor.ts";
import type {
  FailedStep,
  Materialisation,
  RelationshipMaterialisation,
  TakenStep,
} from "./materialisation.ts";

/** Traceable step produced during live execution or materialisation. */
export type ExecutionStep = TakenStep &
  Readonly<{
    outcome: string;
    materialisation?: RelationshipMaterialisation;
    trace: string;
  }>;

/** A check that a journey declares. The model knows what its provider is. */
export type BoundCheck = Readonly<{
  id: string;
  provider: unknown;
}>;

/**
 * What a suite has performed: one Journey of the model in one session, or whatever the resolver finds to do at these
 * Touchpoints. A Touchpoint is where somebody acts. The suite says for each how to reach it and what is entered there.
 */
export type Selection =
  | Readonly<{ kind: "journey"; journey: Id }>
  | Readonly<{ kind: "touchpoints"; touchpoints: readonly Id[] }>;

export type PrepareJourneyRequest = Readonly<{
  source: string;
  select: Selection;
  /** Creates what chooses the way, once the model is loaded. */
  createResolver: (model: unknown) => unknown;
  checks: readonly BoundCheck[];
  strategy?: InteractionStrategy;
  continuation?: ContinuationGate;
}>;

export type JourneyRunOptions = Readonly<{
  artifacts?: ArtifactDirectory;
}>;

/** Semantic result of executing a journey live; preserves taken steps and failed step actions. */
export type ExecutionOutcome =
  | Readonly<{
      kind: "completed";
      steps: readonly ExecutionStep[];
      summary: string;
    }>
  | Readonly<{
      kind: "failed";
      steps: readonly ExecutionStep[];
      failedStep?: FailedStep;
      error: Error;
    }>;

/** Semantic result of materialising a journey; preserves taken steps and failed step actions. */
export type MaterialiseOutcome =
  | Readonly<{
      kind: "completed";
      steps: readonly ExecutionStep[];
      materialisation: Materialisation;
    }>
  | Readonly<{
      kind: "failed";
      steps: readonly ExecutionStep[];
      failedStep?: FailedStep;
      error: Error;
    }>;

/** A journey whose input is known, so that it can be performed in a session. */
export type BoundJourney = Readonly<{
  /** Verifies what each Effect did to Artifacts. Without `verification`, all of it stays unverified. */
  execute(
    session: Session,
    verification?: EffectVerification,
  ): Promise<ExecutionOutcome>;
  materialise(session: Session): Promise<MaterialiseOutcome>;
}>;

/** What the model alone determines of a journey in one session, whatever is later entered in it. */
export type PreparedJourney = Readonly<{
  caseId?: string;
  /** Where it is performed, if the suite selects Touchpoints. */
  touchpoint?: Id;
  entry: Id;
  /** Every Artifact that an Effect of the model produces or consumes, whether or not it happens in this journey. */
  artifacts: readonly Id[];
  /** Out-of-band target tracking needed during live execution. */
  trackTargets?: TargetTracking;
  /** Refuses values that the model cannot enter. `transitionValues` say what is entered, by transition. */
  bind(transitionValues: Readonly<Record<Id, TransitionValue>>): BoundJourney;
}>;

/** Performed in this order, each only if the one before it did not fail. An Effect that was not found is no failure here. */
export type PreparedSequence = readonly PreparedJourney[];

export interface ModelBinding {
  /** Independent of each other, such as the cases of a journey. */
  prepare(request: PrepareJourneyRequest): readonly PreparedSequence[];
}
