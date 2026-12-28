// Generic execution seam: zero platform UX concepts, zero modality constants, zero UJG.
import type { CheckResult, DeclaredCheck } from "./checks.ts";
import type { Id } from "./core.ts";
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

/** Result of asking one canonical materialiser to derive physical steps. */
export type CanonicalOutcome =
  | Readonly<{ kind: "steps"; steps: readonly PhysicalStep[] }>
  | Readonly<{ kind: "unknown"; reason: string }>;

/**
 * One canonical route contributor. When multiple canonical materialisers are composed
 * in declared order, at most one provides `prepare` to read shared platform state and
 * advance explicit immutable progression before each materialiser's `derive` is asked.
 */
export type CanonicalMaterialiser<P = unknown, C = unknown> = Readonly<{
  /** True when `derive` expects shared context produced by another materialiser's `prepare`. */
  readonly requiresPrepare?: true;
  prepare?(
    platform: P,
    target: InteractionTarget,
    progression?: unknown,
  ): Promise<Readonly<{ context: C; progression?: unknown }>>;
  derive(
    request: Readonly<{
      platform: P;
      target: InteractionTarget;
      intent: InteractionIntent;
      context: C;
    }>,
  ): CanonicalOutcome | Promise<CanonicalOutcome>;
}>;

/** Safe fallback route discovery invoked only after continuation is authorized. */
export type FallbackMaterialiser<P = unknown> = Readonly<{
  recover(
    platform: P,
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
 * Owns how semantic interaction intents become physical steps (canonical derivation)
 * and, optionally, how alternative safe routes are discovered after an unchanged failure.
 * Separate from Session, which only reads views, performs physical steps, and reports outcomes.
 */
export interface InteractionStrategy<P = unknown> {
  derive(
    platform: P,
    target: InteractionTarget,
    intent: InteractionIntent,
    progression?: unknown,
  ): Promise<DerivationResult>;
  recover?(
    platform: P,
    target: InteractionTarget,
    intent: InteractionIntent,
  ): Promise<RecoveryResult>;
}

/** One black-box execution session bound to a single composite inputMode. */
export interface Session<P = unknown> {
  readonly inputMode: Id;
  /** The longest that a recognition is awaited. */
  readonly timeoutMs: number;
  /** Handle-free platform capabilities published for strategies and observers. */
  readonly platform?: P;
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

export interface Executor<P = unknown> {
  readonly inputMode: Id;
  /** Bound observer check kinds keyed by suite check binding id, for fail-closed preflight before opening a session. */
  readonly boundChecks?: Readonly<Record<string, string>>;
  /** Opens `entry` and closes the session when `work` is done. */
  withSession<T>(
    entry: Id,
    work: (session: Session<P>) => Promise<T>,
    options?: Readonly<{
      trackTargets?: TargetTracking;
    }>,
  ): Promise<T>;
}

/** Concrete input: the text itself, or a resource of the model that states it. */
export type TransitionValue = string | Readonly<{ resource: Id }>;

/** Knows where one application's entries are, and what is entered into it. */
export interface Client {
  urlOf(entry: Id): string;
  /** Input data by transition, and nothing else. One client has one value for a transition, wherever it is taken. */
  readonly transitionValues?: Readonly<Record<Id, TransitionValue>>;
}
