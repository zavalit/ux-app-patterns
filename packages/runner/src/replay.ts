// Model-free Materialisation replay, continuation gate, and check dispatch.
import {
  awaitRead,
  during,
  holds,
  holdsAll,
  Missing,
  type CanonicalFailure,
  type CheckResult,
  type DeclaredCheck,
  type Executor,
  type Expectation,
  type Id,
  type Locator,
  type Materialisation,
  type MaterialisationResult,
  type RecordedInteraction,
  type Session,
  type View,
} from "@ux-app-patterns/execution-model";
import { attemptOutcomeOf, authorizeContinuation } from "./continuation.ts";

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

function validateInteraction(interaction: RecordedInteraction) {
  if (!isNonEmptyString(interaction.inputMode))
    throw new Error("Missing interaction inputMode");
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

/** Reject incomplete artifacts before opening an executor. */
export function requirePerformable(plan: Materialisation) {
  if (
    plan.version !== 3 ||
    !isNonEmptyString(plan.entry) ||
    !isNonEmptyString(plan.inputMode) ||
    !Array.isArray(plan.relationships)
  )
    throw new Error("Unsupported materialisation");
  validateExpectations(plan.opening, true);
  for (const item of plan.relationships) {
    validateExpectations(item.before, false);
    validateExpectations(item.after, true);
    if (item.effect?.standing === "verified")
      validateExpectations(item.effect.expectations, true);
    if (item.temporary && !item.interaction)
      throw new Error("Missing temporary interaction");
    if (item.interaction) validateInteraction(item.interaction);
    for (const fallback of item.fallbacks ?? []) validateInteraction(fallback);
  }
  validateChecks(plan.checks, plan.relationships.length);
}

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

async function replayInteraction(
  session: Session,
  interaction: RecordedInteraction,
  stepIndex: number,
) {
  for (const step of interaction.steps) {
    if (step.target !== undefined) {
      const target = step.target;
      await awaitRead(session, async (view) => {
        const found = await view.match({ locators: target });
        if (found.kind !== "matched" || found.count !== 1)
          throw new Missing("Physical target is not unique");
      });
    }
  }
  await session.replay(interaction.steps, stepIndex);
}

/**
 * Replays a saved Materialisation without any model or resolver.
 * Never rediscovers routes; falls back only when authorized by the continuation gate.
 */
export async function executeMaterialisation(
  executor: Executor,
  materialisation: Materialisation,
): Promise<MaterialisationResult> {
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

  return executor.withSession(
    materialisation.entry,
    async (session) => {
      if (session.inputMode !== materialisation.inputMode)
        throw new Error(
          `Session inputMode ${session.inputMode} does not match materialisation inputMode ${materialisation.inputMode}`,
        );
      const unverified: Id[] = [];
      const assumed: Id[] = [];
      const checks: CheckResult[] = [];
      const canonicalFailures: CanonicalFailure[] = [];

      await awaitRead(session, (view) => verify(view, materialisation.opening));

      for (
        let stepIndex = 0;
        stepIndex < materialisation.relationships.length;
        stepIndex++
      ) {
        const item = materialisation.relationships[stepIndex]!;
        try {
          await awaitRead(session, (view) => verify(view, item.before));
          const see = (view: View) =>
            verify(view, [
              ...item.after,
              ...(item.effect?.standing === "verified"
                ? item.effect.expectations
                : []),
            ]);
          const runWith = async (interaction?: RecordedInteraction) => {
            const perform = async () => {
              if (interaction)
                await replayInteraction(session, interaction, stepIndex);
            };
            if (item.temporary) await during(session, perform, see);
            else {
              await perform();
              await awaitRead(session, see);
            }
          };

          try {
            await runWith(item.interaction);
          } catch (canonicalError) {
            const fallbacks = item.fallbacks ?? [];
            if (!fallbacks.length) throw canonicalError;
            const canonicalMessage =
              canonicalError instanceof Error
                ? canonicalError.message
                : String(canonicalError);
            let lastError: unknown = canonicalError;
            let continuedAt: number | undefined;
            for (let index = 0; index < fallbacks.length; index++) {
              const auth = await authorizeContinuation(
                attemptOutcomeOf(lastError),
                () => confirmExpectations(session, item.before),
              );
              if (auth.kind === "refused")
                throw new Error(
                  `Canonical interaction failed (${canonicalMessage}); fallback refused: ${auth.reason}`,
                  { cause: lastError },
                );
              try {
                await runWith(fallbacks[index]!);
                continuedAt = index;
                break;
              } catch (fallbackError) {
                lastError = fallbackError;
              }
            }
            if (continuedAt === undefined)
              throw new Error(
                `Canonical interaction failed (${canonicalMessage}); all fallbacks failed`,
                { cause: lastError },
              );
            canonicalFailures.push({
              stepIndex,
              relationship: item.relationship,
              message: canonicalMessage,
              continuedWithFallbackIndex: continuedAt,
            });
          }

          if (item.effect?.standing === "unverified")
            unverified.push(item.effect.id);
          assumed.push(...(item.assumed ?? []));

          const stepChecks = (materialisation.checks ?? []).filter(
            (check) => check.atStep === stepIndex,
          );
          for (const check of stepChecks) {
            if (!session.verifyCheck)
              throw new Error(
                `No observer available to verify check ${check.id} (${check.kind})`,
              );
            checks.push(await session.verifyCheck(check));
          }
        } catch (cause) {
          throw new Error(
            `${item.relationship}: ${cause instanceof Error ? cause.message : cause}`,
            { cause },
          );
        }
      }

      return { unverified, assumed, checks, canonicalFailures };
    },
    (() => {
      const targetSteps = (materialisation.checks ?? []).flatMap((check) =>
        check.targetStep !== undefined ? [check.targetStep] : [],
      );
      return targetSteps.length
        ? { trackTargets: { kind: "steps", steps: targetSteps } }
        : undefined;
    })(),
  );
}
