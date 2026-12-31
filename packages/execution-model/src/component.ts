// How an implementation becomes available to a suite. What it then does is stated by the capability it creates.
import type { Contract, Id } from "./core.ts";
import type { ModelBinding, Selection } from "./binding.ts";
import type { ArtifactVerifier } from "./effects.ts";
import type {
  CanonicalMaterialiser,
  Client,
  Executor,
  FallbackMaterialiser,
  InteractionStrategy,
  PlatformCapabilities,
} from "./executor.ts";
import type { Inputs, Preparation } from "./preparation.ts";

export type Settings = Readonly<Record<string, unknown>>;

/** What a module named by `use:` exports by default. `role` says where a suite may use it. */
export type Component<Role extends string, Input, Output> = Readonly<{
  role: Role;
  create: (input: Input) => Output;
}>;

type ForModel<M> = Readonly<{ modelContract: Contract<M> }>;

type ForPlatform<P> = Readonly<{
  platformContract: Contract<P>;
  requiredInputModes?: readonly Id[];
}>;

type ReadOf<P> = P extends PlatformCapabilities<infer R, unknown> ? R : unknown;
type RecoveryOf<P> =
  P extends PlatformCapabilities<unknown, infer E> ? E : unknown;

export type ClientCreateInput = Readonly<{
  options: Settings;
  inputs: Inputs;
}>;

export type ClientComponent = Component<"client", ClientCreateInput, Client>;

export type PreparationCreateInput = Readonly<{
  options: Settings;
  /** Where the suite file is. A component resolves the paths among its own options from here. */
  suiteDirectory: string;
}>;

/** `create` validates the options and performs nothing; what it returns is performed during an execution. */
export type PreparationComponent<Value = unknown> = Component<
  "preparation",
  PreparationCreateInput,
  Preparation<Value>
>;

/** A preparation like any other. Its role says that the host hands what it provides to the journeys. */
export type ArtifactVerifierComponent = Component<
  "artifact-verifier",
  PreparationCreateInput,
  Preparation<ArtifactVerifier>
>;

export type ModelComponent<M = unknown> = Component<
  "model",
  Settings,
  ModelBinding
> &
  ForModel<M>;

export type ResolverCreateInput<M = unknown> = Readonly<{
  model: M;
  options: Settings;
  select: Selection;
}>;

export type ResolverComponent<M = unknown> = Component<
  "resolver",
  ResolverCreateInput<M>,
  unknown
> &
  ForModel<M>;

export type CheckProviderComponent<M = unknown> = Component<
  "check-provider",
  Settings,
  unknown
> &
  ForModel<M> &
  Readonly<{ checkKind: string }>;

export type ObserverComponent<P = unknown> = Component<
  "observer",
  Settings,
  unknown
> &
  ForPlatform<P> &
  Readonly<{ checkKind: string }>;

/** The intended route. */
export type CanonicalMaterialiserComponent<P = unknown> = Component<
  "canonical-materialiser",
  Settings,
  CanonicalMaterialiser<ReadOf<P>>
> &
  ForPlatform<P>;

/** The route that works for now. */
export type FallbackMaterialiserComponent<P = unknown> = Component<
  "fallback-materialiser",
  Settings,
  FallbackMaterialiser<RecoveryOf<P>>
> &
  ForPlatform<P>;

/** An observer of the executor's own platform, for the checks of this id. */
export type BoundExecutorCheck = Readonly<{
  id: string;
  checkKind: string;
  observer: unknown;
}>;

export type ExecutorCreateInput = Readonly<{
  inputMode: Id;
  options: Settings;
}>;

/**
 * `create` validates the options before anything is prepared, also if no journey uses the executor. What it returns
 * connects an executor to the client and the checks of each run, once they exist.
 */
export type ExecutorComponent<P = unknown> = Component<
  "executor",
  ExecutorCreateInput,
  (
    run: Readonly<{ client: Client; checks: readonly BoundExecutorCheck[] }>,
  ) => Executor<ReadOf<P>, RecoveryOf<P>>
> &
  Readonly<{
    platformContract: Contract<P>;
    supportedInputModes: readonly Id[];
    /** Built-in strategy for input modes that have a route of their own without external materialisers. */
    defaultStrategy?: (
      inputMode: Id,
    ) => InteractionStrategy<ReadOf<P>, RecoveryOf<P>> | undefined;
  }>;
