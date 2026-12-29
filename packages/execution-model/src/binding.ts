// What a model offers the host: journeys prepared to run in a session.
import type { Id } from "./core.ts";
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

export type PrepareJourneyRequest = Readonly<{
  source: string;
  select: Id;
  /** Creates what chooses the way, once the model is loaded. */
  createResolver: (model: unknown) => unknown;
  checks: readonly BoundCheck[];
  strategy?: InteractionStrategy;
  continuation?: ContinuationGate;
  /** What the client enters, by transition. */
  transitionValues?: Readonly<Record<Id, TransitionValue>>;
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

export type PreparedJourney = Readonly<{
  caseId?: string;
  entry: Id;
  /** Out-of-band target tracking needed during live execution. */
  trackTargets?: TargetTracking;
  execute(session: Session): Promise<ExecutionOutcome>;
  materialise(session: Session): Promise<MaterialiseOutcome>;
}>;

export interface ModelBinding {
  prepare(request: PrepareJourneyRequest): readonly PreparedJourney[];
}
