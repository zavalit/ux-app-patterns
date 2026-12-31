// Generic execution seam: zero platform UX concepts, zero modality constants, zero UJG.
import type { CheckResult, DeclaredCheck } from "./checks.ts";
import type { Contract, Id } from "./core.ts";
import type { Description, Locator, View } from "./observation.ts";

export type InteractionIntent =
  | Readonly<{ kind: "reach" }>
  | Readonly<{ kind: "activate" }>
  | Readonly<{ kind: "mutate"; value: string }>;

export type InteractionTarget = Readonly<{
  locators: readonly Locator[];
  /** This interaction leaves what an earlier one opened. */
  returns?: true;
}>;

/** Modality-owned description of one physical action performed, for traces and diagnostics. */
export type PerformedAction = Description &
  Readonly<{
    kind: string;
    value?: string;
    detail?: string;
  }>;

/**
 * One physical step executed by a Session and recorded in a Materialisation.
 * Intermediate moves omit `target`; only the final move (or activation when 0 moves)
 * carries the modeled target locator, failing closed if it does not resolve uniquely.
 */
export type PhysicalStep = Readonly<{
  kind: string;
  target?: readonly Locator[];
  params?: Readonly<Record<string, unknown>>;
}>;

/** What an executor observed of the application during a failed interaction attempt. */
export type AttemptOutcome =
  | Readonly<{ kind: "unchanged" }>
  | Readonly<{ kind: "uncertain"; reason: string }>;

/** Outcome of performing one physical step sequence under AttemptOutcome observation. */
export type AttemptResult =
  | Readonly<{
      kind: "succeeded";
      performed: readonly PerformedAction[];
    }>
  | Readonly<{
      kind: "failed";
      performed: readonly PerformedAction[];
      outcome: AttemptOutcome;
      message: string;
      cause?: unknown;
    }>;

export type PerformOptions = Readonly<{
  /** Step index when the executor tracks out-of-band check targets. */
  stepIndex?: number;
}>;

export type ContinuationAuthorization =
  | Readonly<{ kind: "authorized" }>
  | Readonly<{ kind: "refused"; reason: string }>;

/** Runner-owned continuation gate injected by host when fallback recovery is evaluated. */
export type ContinuationGate = (
  outcome: AttemptOutcome,
  confirmBefore: () => Promise<boolean>,
) => Promise<ContinuationAuthorization>;

export type RecoveryResult =
  | Readonly<{ kind: "steps"; steps: readonly PhysicalStep[] }>
  | Readonly<{ kind: "none"; reason: string }>;

/**
 * Separates read-only strategy observation (`read`) from effectful authorized recovery (`recovery`).
 * Keeps canonical derivation structurally unable to probe or mutate the application.
 */
export type PlatformCapabilities<R = unknown, E = unknown> = Readonly<{
  readonly read: R;
  readonly recovery: E;
}>;

/** Result of asking one canonical materialiser to derive physical steps. */
export type CanonicalOutcome =
  | Readonly<{ kind: "steps"; steps: readonly PhysicalStep[] }>
  | Readonly<{ kind: "unknown"; reason: string }>;

/**
 * One canonical route contributor. When multiple canonical materialisers are composed
 * in declared order, at most one provides `prepare` (over read-only observation `R`)
 * declaring `providesContext`, and each materialiser's `derive` is a pure synchronous
 * transformation from prepared context + intent to physical steps (no platform access).
 */
export type CanonicalMaterialiser<R = unknown, C = unknown> = Readonly<{
  /** Context contract produced by `prepare`, verified by `id` during host preflight. */
  readonly providesContext?: Contract<C>;
  /** Context contract required by `derive`, verified by `id` against the preparer at preflight. */
  readonly requiresContext?: Contract<C>;
  prepare?(
    observation: R,
    target: InteractionTarget,
    progression?: unknown,
  ): Promise<Readonly<{ context: C; progression?: unknown }>>;
  derive(
    request: Readonly<{
      target: InteractionTarget;
      intent: InteractionIntent;
      context: C;
    }>,
  ): CanonicalOutcome;
}>;

/** Safe fallback route discovery invoked only after continuation is authorized. */
export type FallbackMaterialiser<E = unknown> = Readonly<{
  recover(
    recovery: E,
    target: InteractionTarget,
    intent: InteractionIntent,
  ): Promise<RecoveryResult>;
}>;

/** Pure output of canonical derivation: physical steps plus the next opaque progression value. */
export type DerivationResult = Readonly<{
  steps: readonly PhysicalStep[];
  progression?: unknown;
}>;

/**
 * Owns how semantic interaction intents become physical steps (canonical derivation over read-only `R`)
 * and, optionally, how alternative safe routes are discovered (over authorized recovery `E`).
 * Separate from Session, which only reads views, performs physical steps, and reports outcomes.
 */
export interface InteractionStrategy<R = unknown, E = unknown> {
  derive(
    observation: R,
    target: InteractionTarget,
    intent: InteractionIntent,
    progression?: unknown,
  ): Promise<DerivationResult>;
  recover?(
    recovery: E,
    target: InteractionTarget,
    intent: InteractionIntent,
  ): Promise<RecoveryResult>;
}

/** One black-box execution session bound to a single composite inputMode. */
export interface Session<R = unknown, E = unknown> {
  readonly inputMode: Id;
  /** The longest that a recognition is awaited. */
  readonly timeoutMs: number;
  /** Strictly read-only platform observation capabilities supplied to canonical derivation. */
  readonly observation?: R;
  /** Effectful platform recovery capabilities supplied only after continuation is authorized. */
  readonly recovery?: E;
  /** What `work` reads, or undefined when the interface changed while it was reading. */
  read<T>(work: (view: View) => Promise<T>): Promise<T | undefined>;
  /**
   * Performs physical steps under AttemptOutcome observation, returning performed actions
   * (including partial actions on failure) by value. Rejects upfront on unknown or malformed steps.
   */
  perform(
    steps: readonly PhysicalStep[],
    options?: PerformOptions,
  ): Promise<AttemptResult>;
  /** Verifies a declared behavioral check via the executor's bound observer. */
  verifyCheck?(check: DeclaredCheck): Promise<CheckResult>;
}

/** Declares which step targets an Executor should retain out-of-band during a session. */
export type TargetTracking =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "steps"; steps: readonly number[] }>
  | Readonly<{ kind: "all" }>;

/**
 * Identifier of a defined, versioned data schema or identifiable native artifact format.
 * @minLength 1
 */
export type DataContractId = string;

/** Identifies the producer and version that generated a data product, enabling compatible reader selection. */
export type DataProducer = Readonly<{
  /** @minLength 1 */
  name: string;
  /** @minLength 1 */
  version?: string;
}>;

/** Directory allocated for session-scoped diagnostic artifacts. */
export type ArtifactDirectory = Readonly<{
  path: string;
}>;

export const DATA_FORMAT_CONTRACT = "mesh/data-format/v1" as const;

/** Appended to the full file name of a native artifact, so metadata names exactly one file. */
export const FORMAT_METADATA_SUFFIX = ".format.json";

/** Metadata a producer writes next to a native artifact once the artifact itself is complete. */
export type DataFormat = Readonly<{
  contract: typeof DATA_FORMAT_CONTRACT;
  version: 1;
  format: DataContractId;
  /** @minLength 1 */
  mediaType?: string;
  producer?: DataProducer;
}>;

/**
 * Contract-aware reference to one artifact produced during a session. A producer returns it
 * only after both the artifact and its metadata were written.
 */
export type ArtifactRef = Readonly<{
  path: string;
  contract: DataContractId;
  mediaType?: string;
  producer?: DataProducer;
}>;

export type SessionOptions = Readonly<{
  trackTargets?: TargetTracking;
  artifacts?: ArtifactDirectory;
}>;

/** Outcome of one session lifecycle, returning artifacts and any teardown failures alongside the session result. */
export type SessionResult<A> =
  | Readonly<{
      kind: "completed";
      result: A;
      artifacts: readonly ArtifactRef[];
      lifecycleErrors?: readonly string[];
    }>
  | Readonly<{
      kind: "failed";
      error: Error;
      artifacts: readonly ArtifactRef[];
      lifecycleErrors?: readonly string[];
    }>;

export interface Executor<R = unknown, E = unknown> {
  readonly inputMode: Id;
  /** Bound observer check kinds keyed by suite check binding id, for fail-closed preflight before opening a session. */
  readonly boundChecks?: Readonly<Record<string, string>>;
  /** Opens `entry` and closes the session when `work` is done. */
  withSession<T>(
    entry: Id,
    work: (session: Session<R, E>) => Promise<T>,
    options?: SessionOptions,
  ): Promise<SessionResult<T>>;
}

/** Concrete input: the text itself, or a resource of the model that states it. */
export type TransitionValue = string | Readonly<{ resource: Id }>;

/**
 * A proxy that all requests of a session go to, whatever address they are for. It can answer for an application at the
 * application's own addresses, wherever that application really runs.
 */
export type ClientProxy = Readonly<{
  /** Where it listens, for example `http://127.0.0.1:8080`. */
  server: string;
  /**
   * SHA-256 digest of its public key (SPKI in DER form), as base64, if it answers https itself. The session accepts this
   * key for every address. No other certificate is accepted that would not be without it.
   */
  publicKey?: string;
}>;

/** Knows how one application is reached, and nothing about who acts there or what is entered. */
export interface Client {
  urlOf(entry: Id): string;
  /** An executor that cannot use it must not open a session: the addresses may lead to another application. */
  readonly proxy?: ClientProxy;
}
