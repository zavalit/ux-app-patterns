// Model-free Materialisation replay, continuation gate, and check dispatch.
import {
  awaitRead,
  during,
  holds,
  holdsAll,
  Missing,
  verifyEffect,
  type AttemptResult,
  type CanonicalFailure,
  type CheckResult,
  type DeclaredCheck,
  type Effect,
  type EffectVerification,
  type Executor,
  type Expectation,
  type Id,
  type JourneyRunOptions,
  type Locator,
  type Materialisation,
  type MaterialisationOutcome,
  type PerformedAction,
  type PhysicalStep,
  type RecordedInteraction,
  type RelationshipMaterialisation,
  type Session,
  type SessionOptions,
  type SessionResult,
  type TakenStep,
  type View,
} from "@ux-app-patterns/execution-model";
import { authorizeContinuation } from "./continuation.ts";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validateLocators(locators: readonly Locator[]) {
  if (!Array.isArray(locators) || !locators.length)
    throw new Error("Missing portable locator");
  for (const locator of locators) {
    if (!locator || !isNonEmptyString(locator.locator))
      throw new Error("Not a portable locator");
    switch (locator.kind) {
      case "accessible":
        if (locator.within.length) validateLocators(locator.within);
        for (const relation of locator.relations)
          validateLocators([relation.target]);
        break;
      case "custom":
        if (locator.within.length) validateLocators(locator.within);
        break;
      default:
        throw new Error("Not a portable locator");
    }
  }
}

function validateExpectations(
  items: readonly Expectation[],
  required: boolean,
) {
  if (!Array.isArray(items) || (required && !items.length))
    throw new Error("Missing observation requirements");
  for (const item of items) {
    if (!isNonEmptyString(item.subject))
      throw new Error("Missing expectation subject");
    validateLocators(item.locators);
    if (item.inside) validateLocators(item.inside);
  }
}

/** One artifact is performed through one session, so everything recorded in it has the inputMode of that session. */
function validateInteraction(
  plan: Materialisation,
  item: RelationshipMaterialisation,
  part: "interaction" | "fallback",
) {
  const interaction = item[part];
  if (!interaction) return;
  if (interaction.inputMode !== plan.inputMode)
    throw new Error(
      `${item.relationship}: ${part} inputMode ${interaction.inputMode} does not match materialisation inputMode ${plan.inputMode}`,
    );
  if (!Array.isArray(interaction.steps) || !interaction.steps.length)
    throw new Error("Missing physical steps");
  let hasTarget = false;
  for (const step of interaction.steps) {
    if (!step || !isNonEmptyString(step.kind))
      throw new Error("Unsupported physical step");
    if (step.target !== undefined) {
      validateLocators(step.target);
      hasTarget = true;
    }
  }
  if (!hasTarget)
    throw new Error("Interaction must target at least one modeled locator");
}

function validateChecks(
  checks: readonly DeclaredCheck[] | undefined,
  relationshipCount: number,
) {
  if (checks === undefined) return;
  if (!Array.isArray(checks))
    throw new Error("Materialisation checks must be an array");
  const ids = new Set<string>();
  for (const check of checks) {
    if (!check || !isNonEmptyString(check.id))
      throw new Error("Declared check missing id");
    if (!isNonEmptyString(check.binding))
      throw new Error(`Declared check ${check.id} missing binding`);
    if (ids.has(check.id))
      throw new Error(`Duplicate declared check ${check.id}`);
    ids.add(check.id);
    if (!isNonEmptyString(check.kind))
      throw new Error(`Declared check ${check.id} missing kind`);
    if (
      !Number.isInteger(check.atStep) ||
      check.atStep < 0 ||
      check.atStep >= relationshipCount
    )
      throw new Error(`Declared check ${check.id} has invalid atStep`);
    if (
      check.targetStep !== undefined &&
      (!Number.isInteger(check.targetStep) ||
        check.targetStep < 0 ||
        check.targetStep > check.atStep)
    )
      throw new Error(`Declared check ${check.id} has invalid targetStep`);
  }
}

function validateEffect({ id, produced, consumed }: Effect) {
  if (!isNonEmptyString(id)) throw new Error("Missing effect id");
  for (const artifacts of [produced, consumed])
    if (
      !Array.isArray(artifacts) ||
      !artifacts.every((artifact) => isNonEmptyString(artifact?.id))
    )
      throw new Error(`${id}: missing Artifacts`);
}

/** Reject incomplete artifacts before opening an executor. */
export function requirePerformable(plan: Materialisation) {
  if (plan.version !== 5)
    throw new Error(
      `Unsupported materialisation: it has format ${plan.version}, and this runner needs 5. Materialise it again`,
    );
  if (
    !isNonEmptyString(plan.entry) ||
    !isNonEmptyString(plan.inputMode) ||
    !Array.isArray(plan.relationships)
  )
    throw new Error("Unsupported materialisation");
  validateExpectations(plan.opening, true);
  for (const item of plan.relationships) {
    validateExpectations(item.before, false);
    validateExpectations(item.after, true);
    if (item.effect) validateEffect(item.effect);
    if (item.temporary && !item.interaction)
      throw new Error("Missing temporary interaction");
    validateInteraction(plan, item, "interaction");
    validateInteraction(plan, item, "fallback");
  }
  validateChecks(plan.checks, plan.relationships.length);
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const asError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error), { cause: error });

async function verify(view: View, expectations: readonly Expectation[]) {
  for (const expectation of expectations)
    if (!(await holds(view, expectation)))
      throw new Missing(`${expectation.subject} did not hold`);
}

async function confirmExpectations(
  session: Session,
  expectations: readonly Expectation[],
): Promise<boolean> {
  if (!expectations.length) return true;
  return (await session.read((view) => holdsAll(view, expectations))) === true;
}

type FailedAttempt = Extract<AttemptResult, { kind: "failed" }>;

async function verifyUniqueTargets(
  session: Session,
  steps: readonly PhysicalStep[],
): Promise<void> {
  for (const step of steps) {
    if (step.target !== undefined) {
      const target = step.target;
      await awaitRead(session, async (view) => {
        const found = await view.match({ locators: target });
        if (found.kind !== "matched" || found.count !== 1)
          throw new Missing("Physical target is not unique");
      });
    }
  }
}

/**
 * Replays a saved Materialisation without any model or resolver.
 * Never rediscovers routes; falls back only when authorized by the continuation gate.
 * Verifies each Effect anew. What that establishes is part of its step, and never ends the replay.
 * Returns every relationship taken in both completed and failed outcomes; preflight errors reject before opening a session.
 */
export async function executeMaterialisation(
  executor: Executor,
  materialisation: Materialisation,
  options?: JourneyRunOptions,
  verification?: EffectVerification,
): Promise<SessionResult<MaterialisationOutcome>> {
  requirePerformable(materialisation);
  if (executor.inputMode !== materialisation.inputMode)
    throw new Error(
      `Executor inputMode ${executor.inputMode} does not match materialisation inputMode ${materialisation.inputMode}`,
    );
  if (materialisation.checks?.length) {
    const bound = executor.boundChecks;
    for (const check of materialisation.checks) {
      if (!bound || !Object.hasOwn(bound, check.binding))
        throw new Error(
          `No observer bound on executor for check ${check.id} (binding ${check.binding})`,
        );
      if (bound[check.binding] !== check.kind)
        throw new Error(
          `Executor observer for check ${check.binding} expects ${bound[check.binding]}, got ${check.kind}`,
        );
    }
  }

  const targetSteps = (materialisation.checks ?? []).flatMap((check) =>
    check.targetStep !== undefined ? [check.targetStep] : [],
  );
  const sessionOptions: SessionOptions = {
    ...(targetSteps.length
      ? { trackTargets: { kind: "steps" as const, steps: targetSteps } }
      : {}),
    ...(options?.artifacts ? { artifacts: options.artifacts } : {}),
  };

  return executor.withSession(
    materialisation.entry,
    async (session): Promise<MaterialisationOutcome> => {
      if (session.inputMode !== materialisation.inputMode)
        throw new Error(
          `Session inputMode ${session.inputMode} does not match materialisation inputMode ${materialisation.inputMode}`,
        );
      const steps: TakenStep[] = [];
      const assumed: Id[] = [];
      const checks: CheckResult[] = [];
      const canonicalFailures: CanonicalFailure[] = [];

      try {
        await awaitRead(session, (view) =>
          verify(view, materialisation.opening),
        );
      } catch (cause) {
        return { kind: "failed", steps, error: asError(cause) };
      }

      for (
        let stepIndex = 0;
        stepIndex < materialisation.relationships.length;
        stepIndex++
      ) {
        const item = materialisation.relationships[stepIndex]!;
        const performed: PerformedAction[] = [];
        let canonicalFailure: CanonicalFailure | undefined;
        try {
          await awaitRead(session, (view) => verify(view, item.before));
          const see = (view: View) => verify(view, item.after);
          const runWith = async (
            interaction?: RecordedInteraction,
          ): Promise<FailedAttempt | undefined> => {
            let attemptFailure: FailedAttempt | undefined;
            const perform = async () => {
              if (!interaction) return;
              await verifyUniqueTargets(session, interaction.steps);
              const result = await session.perform(interaction.steps, {
                stepIndex,
              });
              performed.push(...result.performed);
              if (result.kind === "failed") {
                attemptFailure = result;
                throw new Error(result.message, { cause: result.cause });
              }
            };
            try {
              if (item.temporary) await during(session, perform, see);
              else {
                await perform();
                await awaitRead(session, see);
              }
              return undefined;
            } catch (error) {
              if (attemptFailure) return attemptFailure;
              throw error;
            }
          };

          const failedAttempt = await runWith(item.interaction);
          if (failedAttempt) {
            if (!item.fallback)
              throw new Error(failedAttempt.message, {
                cause: failedAttempt.cause,
              });
            const auth = await authorizeContinuation(
              failedAttempt.outcome,
              () => confirmExpectations(session, item.before),
            );
            if (auth.kind === "refused")
              throw new Error(
                `Canonical interaction failed (${failedAttempt.message}); fallback refused: ${auth.reason}`,
                { cause: failedAttempt.cause },
              );
            try {
              const fallbackFailure = await runWith(item.fallback);
              if (fallbackFailure)
                throw new Error(fallbackFailure.message, {
                  cause: fallbackFailure.cause,
                });
            } catch (fallbackError) {
              throw new Error(
                `Canonical interaction failed (${failedAttempt.message}); fallback failed: ${messageOf(fallbackError)}`,
                { cause: fallbackError },
              );
            }
            canonicalFailure = {
              stepIndex,
              relationship: item.relationship,
              message: failedAttempt.message,
            };
            canonicalFailures.push(canonicalFailure);
          }

          assumed.push(...(item.assumed ?? []));

          const results: CheckResult[] = [];
          for (const check of materialisation.checks ?? []) {
            if (check.atStep !== stepIndex) continue;
            if (!session.verifyCheck)
              throw new Error(
                `No observer available to verify check ${check.id} (${check.kind})`,
              );
            results.push(await session.verifyCheck(check));
          }
          checks.push(...results);
          const effect =
            item.effect &&
            (await verifyEffect(
              item.effect,
              { step: stepIndex, relationship: item.relationship },
              verification,
            ));
          steps.push({
            relationship: item.relationship,
            performed,
            ...(canonicalFailure && { canonicalFailure }),
            ...(results.length && { checks: results }),
            ...(effect && { effect }),
          });
        } catch (cause) {
          return {
            kind: "failed",
            steps,
            failedStep: {
              stepIndex,
              relationship: item.relationship,
              performed,
              ...(canonicalFailure && { canonicalFailure }),
            },
            error: new Error(`${item.relationship}: ${messageOf(cause)}`, {
              cause,
            }),
          };
        }
      }

      return {
        kind: "completed",
        steps,
        result: { assumed, checks, canonicalFailures },
      };
    },
    sessionOptions,
  );
}
