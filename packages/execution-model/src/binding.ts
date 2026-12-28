// Generic plugin & ModelBinding contracts so host composes components purely by Contract.id.
import type { Contract, Id } from "./core.ts";
import type {
  Client,
  ContinuationGate,
  Executor,
  InteractionStrategy,
  TransitionValue,
} from "./executor.ts";
import type {
  Materialisation,
  RelationshipMaterialisation,
  TakenStep,
} from "./materialisation.ts";

export type Settings = Readonly<Record<string, unknown>>;

/** Traceable step emitted during live execution or materialisation. */
export type ExecutionStep = TakenStep &
  Readonly<{
    outcome: string;
    materialisation?: RelationshipMaterialisation;
    trace(): string;
    /** Model-specific step payload, opaque to host and runner. */
    detail?: unknown;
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

/** One way to find a route. */
export type MaterialiserPlugin<P = unknown> = Readonly<{
  kind: "materialiser";
  role: MaterialiserRole;
  platformContract: Contract<P>;
  requiredInputModes?: readonly Id[];
  create(options: Settings): unknown;
}>;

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

export type PreparedJourney = Readonly<{
  caseId?: string;
  entry: Id;
  execute(
    executor: Executor,
    record: (step: ExecutionStep) => void | Promise<void>,
  ): Promise<string>;
  materialise(
    executor: Executor,
    record?: (step: ExecutionStep) => void | Promise<void>,
  ): Promise<Materialisation>;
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

export type BoundMaterialiser<P = unknown> = Readonly<{
  plugin: MaterialiserPlugin<P>;
  options: Settings;
}>;

export type ExecutorCreateInput<P = unknown> = Readonly<{
  inputMode: Id;
  options: Settings;
  client: Client;
  checks: readonly BoundExecutorCheck<P>[];
}>;

export type StrategyCreateInput<P = unknown> = Readonly<{
  inputMode: Id;
  /** In the order in which they are asked; the first that has a route wins. */
  canonical: readonly BoundMaterialiser<P>[];
  fallback?: BoundMaterialiser<P>;
}>;

export type ExecutorPlugin<P = unknown> = Readonly<{
  kind: "executor";
  platformContract: Contract<P>;
  supportedInputModes: readonly Id[];
  create(input: ExecutorCreateInput<P>): Executor<P>;
  createStrategy(input: StrategyCreateInput<P>): InteractionStrategy<P>;
}>;

export type Plugin =
  | ModelPlugin
  | ResolverPlugin
  | CheckProviderPlugin
  | ExecutorPlugin
  | ObserverPlugin
  | MaterialiserPlugin
  | ClientPlugin;
