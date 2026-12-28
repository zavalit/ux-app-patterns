// Generic plugin & ModelBinding contracts so host composes components purely by Contract.id.
import type { Contract, Id } from "./core.ts";
import type {
  ArtifactDirectory,
  CanonicalMaterialiser,
  Client,
  ContinuationGate,
  Executor,
  FallbackMaterialiser,
  InteractionStrategy,
  PlatformCapabilities,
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

export type Settings = Readonly<Record<string, unknown>>;

/** Traceable step produced during live execution or materialisation. */
export type ExecutionStep = TakenStep &
  Readonly<{
    outcome: string;
    materialisation?: RelationshipMaterialisation;
    trace: string;
  }>;

export type ResolverPlugin<M = unknown> = Readonly<{
  kind: "resolver";
  modelContract: Contract<M>;
  create(model: M, options: Settings, select: Id): unknown;
}>;

export type CheckProviderPlugin<M = unknown> = Readonly<{
  kind: "check-provider";
  modelContract: Contract<M>;
  checkKind: string;
  create(options: Settings): unknown;
}>;

export type ObserverPlugin<P = unknown> = Readonly<{
  kind: "observer";
  platformContract: Contract<P>;
  checkKind: string;
  requiredInputModes?: readonly Id[];
  create(options: Settings): unknown;
}>;

/** Canonical is the intended route, fallback the one that works for now. */
export type MaterialiserRole = "canonical" | "fallback";

type ReadOf<P> = P extends PlatformCapabilities<infer R, unknown> ? R : unknown;
type RecoveryOf<P> =
  P extends PlatformCapabilities<unknown, infer E> ? E : unknown;

export type CanonicalMaterialiserPlugin<P = unknown> = Readonly<{
  kind: "materialiser";
  role: "canonical";
  platformContract: Contract<P>;
  requiredInputModes?: readonly Id[];
  create(options: Settings): CanonicalMaterialiser<ReadOf<P>>;
}>;

export type FallbackMaterialiserPlugin<P = unknown> = Readonly<{
  kind: "materialiser";
  role: "fallback";
  platformContract: Contract<P>;
  requiredInputModes?: readonly Id[];
  create(options: Settings): FallbackMaterialiser<RecoveryOf<P>>;
}>;

/** One way to find a route. */
export type MaterialiserPlugin<P = unknown> =
  CanonicalMaterialiserPlugin<P> | FallbackMaterialiserPlugin<P>;

export type ClientPlugin = Readonly<{
  kind: "client";
  create(options: Settings): Client;
}>;

export type BoundCheck = Readonly<{
  id: string;
  plugin: CheckProviderPlugin;
  options: Settings;
}>;

export type PrepareJourneyRequest = Readonly<{
  source: string;
  select: Id;
  resolver: Readonly<{ plugin: ResolverPlugin; options: Settings }>;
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

export interface ModelBinding<M = unknown> {
  readonly modelContract: Contract<M>;
  prepare(request: PrepareJourneyRequest): readonly PreparedJourney[];
}

export type ModelPlugin<M = unknown> = Readonly<{
  kind: "model";
  modelContract: Contract<M>;
  create(options: Settings): ModelBinding<M>;
}>;

export type BoundExecutorCheck<P = unknown> = Readonly<{
  id: string;
  observer: ObserverPlugin<P>;
  options: Settings;
}>;

export type ExecutorCreateInput<P = unknown> = Readonly<{
  inputMode: Id;
  options: Settings;
  client: Client;
  checks: readonly BoundExecutorCheck<P>[];
}>;

export type ExecutorPlugin<P = unknown> = Readonly<{
  kind: "executor";
  platformContract: Contract<P>;
  supportedInputModes: readonly Id[];
  create(input: ExecutorCreateInput<P>): Executor<ReadOf<P>, RecoveryOf<P>>;
  /** Built-in strategy for input modes that have a route of their own without external materialisers. */
  defaultStrategy?(
    inputMode: Id,
  ): InteractionStrategy<ReadOf<P>, RecoveryOf<P>> | undefined;
}>;

export type Plugin =
  | ModelPlugin
  | ResolverPlugin
  | CheckProviderPlugin
  | ExecutorPlugin
  | ObserverPlugin
  | MaterialiserPlugin
  | ClientPlugin;
