// How a step is taken and a check is verified. A live run and a replay both do it here, so they tell the same.
import type { DeclaredCheck } from "./checks.ts";
import { messageOf } from "./core.ts";
import type { Attempt, Emit, StepFailure, StepRef, Taken } from "./events.ts";
import type { PerformedAction, Session } from "./executor.ts";
import type { MaterialiserRole } from "./materialisation.ts";

/** Thrown where a step fails once its performance has begun. Any other error means that nothing was performed. */
export class StepError extends Error {
  override name = "StepError";
  readonly failure: StepFailure;
  constructor(message: string, failure: StepFailure, options?: ErrorOptions) {
    super(message, options);
    this.failure = failure;
  }
}

const failureOf = (error: unknown): StepFailure =>
  error instanceof StepError
    ? error.failure
    : { phase: "offer", attempts: [], reason: messageOf(error) };

/** Takes one step by `take`, and tells that it starts and how it ends. */
export async function takeStep<T>(
  emit: Emit,
  step: StepRef,
  take: () => Promise<T>,
  takenOf: (value: T) => Taken,
): Promise<T> {
  emit({ kind: "step-started", step });
  let value: T;
  try {
    value = await take();
  } catch (error) {
    emit({ kind: "step-failed", step, ...failureOf(error) });
    throw error;
  }
  emit({ kind: "step-taken", step, ...takenOf(value) });
  return value;
}

/** Performs `work` by one route. `keep` gets what came of it, also when it rejects. */
export async function attempt(
  route: MaterialiserRole,
  work: (record: (action: PerformedAction) => void) => Promise<void>,
  keep: (attempt: Attempt) => void,
): Promise<void> {
  const performed: PerformedAction[] = [];
  try {
    await work((action) => {
      performed.push(action);
    });
  } catch (error) {
    keep({ route, performed, failed: messageOf(error) });
    throw error;
  }
  keep({ route, performed });
}

/** Has the bound observer verify `check`, and tells what it found. */
export async function verifyCheck(
  emit: Emit,
  session: Pick<Session, "verifyCheck">,
  check: DeclaredCheck,
): Promise<void> {
  if (!session.verifyCheck)
    throw new Error(
      `No observer available to verify check ${check.id} (${check.kind})`,
    );
  emit({ kind: "checked", check, result: await session.verifyCheck(check) });
}
