// Model-free Materialisation replay, continuation gate, and check dispatch.
import {
  attempt,
  awaitRead,
  during,
  holds,
  holdsAll,
  messageOf,
  Missing,
  resultOf,
  StepError,
  takeStep,
  verifyCheck,
  type Attempt,
  type DeclaredCheck,
  type Emit,
  type Executor,
  type Expectation,
  type Locator,
  type Materialisation,
  type MaterialisationResult,
  type MaterialiserRole,
  type PerformedAction,
  type RecordedInteraction,
  type RelationshipMaterialisation,
  type RunEvent,
  type Session,
  type StepFailure,
  type StepRef,
  type Taken,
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

/** Reject incomplete artifacts before opening an executor. */
export function requirePerformable(plan: Materialisation) {
  if (plan.version !== 4)
    throw new Error(
      `Unsupported materialisation: it has format ${plan.version}, and this runner needs 4. Materialise it again`,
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
    if (item.effect?.standing === "verified")
      validateExpectations(item.effect.expectations, true);
    if (item.temporary && !item.interaction)
      throw new Error("Missing temporary interaction");
    validateInteraction(plan, item, "interaction");
    validateInteraction(plan, item, "fallback");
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
  record: (performed: PerformedAction) => void,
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
  await session.replay(interaction.steps, stepIndex, record);
}

const stepOf = (
  index: number,
  { relationship, source, direction }: RelationshipMaterialisation,
): StepRef => ({
  index,
  relationship,
  ...(source !== undefined && { source }),
  ...(direction && { direction }),
});

const takenOf = (
  { destination, assumed, effect }: RelationshipMaterialisation,
  attempts: readonly Attempt[],
): Taken => ({
  destination,
  attempts,
  ...(assumed && { assumed }),
  ...(effect && { effect: { id: effect.id, standing: effect.standing } }),
});

/** Takes one recorded relationship, by its fallback only where the continuation gate authorizes that. */
async function takeRecorded(
  session: Session,
  item: RelationshipMaterialisation,
  stepIndex: number,
): Promise<readonly Attempt[]> {
  await awaitRead(session, (view) => verify(view, item.before));
  const attempts: Attempt[] = [];
  let phase: StepFailure["phase"] = "perform";
  const see = (view: View) =>
    verify(view, [
      ...item.after,
      ...(item.effect?.standing === "verified" ? item.effect.expectations : []),
    ]);
  const runWith = async (
    route: MaterialiserRole,
    interaction?: RecordedInteraction,
  ) => {
    const perform = async () => {
      if (interaction)
        await attempt(
          route,
          (record) =>
            replayInteraction(session, interaction, stepIndex, record),
          (tried) => attempts.push(tried),
        );
      phase = "arrive";
    };
    if (item.temporary) await during(session, perform, see);
    else {
      await perform();
      await awaitRead(session, see);
    }
  };

  try {
    try {
      await runWith("canonical", item.interaction);
    } catch (canonicalError) {
      if (!item.fallback) throw canonicalError;
      const message = messageOf(canonicalError);
      const auth = await authorizeContinuation(
        attemptOutcomeOf(canonicalError),
        () => confirmExpectations(session, item.before),
      );
      if (auth.kind === "refused")
        throw new Error(
          `Canonical interaction failed (${message}); fallback refused: ${auth.reason}`,
          { cause: canonicalError },
        );
      try {
        await runWith("fallback", item.fallback);
      } catch (fallbackError) {
        throw new Error(
          `Canonical interaction failed (${message}); fallback failed: ${messageOf(fallbackError)}`,
          { cause: fallbackError },
        );
      }
    }
  } catch (cause) {
    const reason = messageOf(cause);
    throw new StepError(reason, { phase, attempts, reason }, { cause });
  }
  return attempts;
}

/**
 * Replays a saved Materialisation without any model or resolver.
 * Never rediscovers routes; falls back only when authorized by the continuation gate.
 * `emit` hears every step, so the path is known even if a later one fails.
 */
export async function executeMaterialisation(
  executor: Executor,
  materialisation: Materialisation,
  emit: Emit = () => {},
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
      const { opening, relationships, checks = [] } = materialisation;
      const events: RunEvent[] = [];
      const tell: Emit = (event) => {
        events.push(event);
        emit(event);
      };

      await awaitRead(session, (view) => verify(view, opening));

      for (const [index, item] of relationships.entries()) {
        try {
          await takeStep(
            tell,
            stepOf(index, item),
            () => takeRecorded(session, item, index),
            (attempts) => takenOf(item, attempts),
          );
          for (const check of checks)
            if (check.atStep === index) await verifyCheck(tell, session, check);
        } catch (cause) {
          throw new Error(`${item.relationship}: ${messageOf(cause)}`, {
            cause,
          });
        }
      }

      return resultOf(events);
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
