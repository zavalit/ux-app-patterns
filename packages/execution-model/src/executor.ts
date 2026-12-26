// Generic execution seam: zero platform UX concepts, zero modality constants, zero UJG.
import type { CheckResult, DeclaredCheck } from "./checks.ts";
import type { Id } from "./core.ts";
import type { Description, Locator, View } from "./observation.ts";

export type InteractionIntent =
  | Readonly<{ kind: "reach" }>
  | Readonly<{ kind: "activate" }>
  | Readonly<{ kind: "mutate"; value: string }>;

export type InteractionTarget = Description &
  Readonly<{
    locators: readonly Locator[];
    /** Step index when the executor tracks out-of-band check targets during live runs. */
    stepIndex?: number;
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
 * One recorded physical step in a Materialisation.
 * Intermediate moves omit `target`; only the final move (or activation when 0 moves)
 * carries the modeled target locator, failing closed if it does not resolve uniquely.
 */
export type PhysicalStep = Readonly<{
  kind: string;
  target?: readonly Locator[];
  params?: Readonly<Record<string, unknown>>;
}>;

export type InteractionEvent = Readonly<{
  performed: PerformedAction;
  step?: PhysicalStep;
}>;

/** What an executor observed of the application during a failed interaction attempt. */
export type AttemptOutcome =
  | Readonly<{ kind: "unchanged" }>
  | Readonly<{ kind: "uncertain"; reason: string }>;

/** Thrown by a Session when an interaction or replay fails with an observed AttemptOutcome. */
export class AttemptError extends Error {
  override readonly name = "AttemptError";
  readonly outcome: AttemptOutcome;
  constructor(
    message: string,
    outcome: AttemptOutcome,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.outcome = outcome;
  }
}

export type ContinuationAuthorization =
  | Readonly<{ kind: "authorized" }>
  | Readonly<{ kind: "refused"; reason: string }>;

/** Runner-owned continuation gate injected by host when fallback recovery is evaluated. */
export type ContinuationGate = (
  error: unknown,
  confirmBefore: () => Promise<boolean>,
) => Promise<ContinuationAuthorization>;

export type RecoveryResult =
  | Readonly<{ kind: "steps"; steps: readonly PhysicalStep[] }>
  | Readonly<{ kind: "none"; reason: string }>;

/** One black-box execution session bound to a single composite inputMode. */
export interface Session {
  readonly inputMode: Id;
  /** The longest that a recognition is awaited. */
  readonly timeoutMs: number;
  /** What `work` reads, or undefined when the interface changed while it was reading. */
  read<T>(work: (view: View) => Promise<T>): Promise<T | undefined>;
  /** Performs one semantic interaction intent through this session's single inputMode. */
  interact(
    target: InteractionTarget,
    intent: InteractionIntent,
    record: (event: InteractionEvent) => void | Promise<void>,
  ): Promise<void>;
  /** Pure canonical step derivation when a canonical materialiser is attached (never executes or retries). */
  derive?(
    target: InteractionTarget,
    intent: InteractionIntent,
  ): Promise<readonly PhysicalStep[]>;
  /** Safe fallback step discovery from observed state when a fallback materialiser is attached. */
  recover?(
    target: InteractionTarget,
    intent: InteractionIntent,
  ): Promise<RecoveryResult>;
  /**
   * Replays all recorded physical steps of one interaction under AttemptOutcome observation;
   * any `step.target` is already verified unique.
   */
  replay(
    steps: readonly PhysicalStep[],
    stepIndex: number,
    record?: (performed: PerformedAction) => void | Promise<void>,
  ): Promise<void>;
  /** Verifies a declared behavioral check via the executor's bound observer. */
  verifyCheck?(check: DeclaredCheck): Promise<CheckResult>;
}

/** Declares which step targets an Executor should retain out-of-band during a session. */
export type TargetTracking =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "steps"; steps: readonly number[] }>
  | Readonly<{ kind: "all" }>;

export interface Executor {
  readonly inputMode: Id;
  /** Bound observer check kinds keyed by suite check binding id, for fail-closed preflight before opening a session. */
  readonly boundChecks?: Readonly<Record<string, string>>;
  /** Opens `entry` and closes the session when `work` is done. */
  withSession<T>(
    entry: Id,
    work: (session: Session) => Promise<T>,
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
