// Distinct, versioned structured data contracts for live execution, materialisation,
// and replay outcomes, reusing shared serialization and fail-closed decoding logic.
// Preserves full semantic domain outcomes without reducing them to report projections.
import type {
  AccessibleLocator,
  CanonicalFailure,
  CheckResult,
  CustomLocator,
  DataContractId,
  ExecutionOutcome,
  ExecutionStep,
  Expectation,
  FailedStep,
  Id,
  Locator,
  MaterialisationOutcome,
  MaterialisationResult,
  MaterialiseOutcome,
  PerformedAction,
  PhysicalStep,
  RecordedInteraction,
  RelationshipMaterialisation,
  SessionResult,
  TakenStep,
} from "@ux-app-patterns/execution-model";
import type {
  ExecutionScope,
  ExecutionScopeId,
  Run,
  RunId,
  SuiteExecutionId,
} from "../suite.ts";

export const LIVE_EXECUTION_OUTCOME_CONTRACT =
  "mesh/execution-outcome/v1" as const;
export const MATERIALISE_OUTCOME_CONTRACT =
  "mesh/materialise-outcome/v1" as const;
export const REPLAY_OUTCOME_CONTRACT = "mesh/replay-outcome/v1" as const;

export type SerializedError = Readonly<{
  name: string;
  message: string;
}>;

export type OutcomeRunIdentity = Readonly<{
  runId: RunId;
  test: string;
  journey: string;
  caseId?: string;
  executor: string;
  inputMode: Id;
  declaredChecks: readonly string[];
}>;

/**
 * Operational completion of the execution boundary, strictly separate from semantic verification.
 * - `completed`: executor session ran and returned a semantic outcome (which itself may be completed or failed).
 * - `failed`: executor session itself failed operationally (e.g. launch/navigation error).
 * - `not-started`: operation rejected before a session opened (e.g. missing Materialisation or preflight mismatch).
 */
export type PersistedSessionState<SemanticOutcome> =
  | Readonly<{ kind: "completed"; outcome: SemanticOutcome }>
  | Readonly<{ kind: "failed"; error: SerializedError }>
  | Readonly<{ kind: "not-started"; error: SerializedError }>;

export type PersistedOutcomeEnvelope<
  ContractId extends DataContractId,
  SemanticOutcome,
> = Readonly<{
  contract: ContractId;
  version: 1;
  suiteExecution: SuiteExecutionId;
  scope: ExecutionScopeId;
  run: OutcomeRunIdentity;
  session: PersistedSessionState<SemanticOutcome>;
  lifecycleErrors?: readonly string[];
  operationalError?: SerializedError;
}>;

export type SerializedLiveOutcome =
  | Readonly<{
      kind: "completed";
      steps: readonly ExecutionStep[];
      summary: string;
    }>
  | Readonly<{
      kind: "failed";
      steps: readonly ExecutionStep[];
      failedStep?: FailedStep;
      error: SerializedError;
    }>;

export type PersistedLiveExecutionOutcome = PersistedOutcomeEnvelope<
  typeof LIVE_EXECUTION_OUTCOME_CONTRACT,
  SerializedLiveOutcome
>;

export type SerializedMaterialiseOutcome =
  | Readonly<{
      kind: "completed";
      steps: readonly ExecutionStep[];
      /** Path to the separate reusable Materialisation document when successfully written. */
      materialisationPath?: string;
    }>
  | Readonly<{
      kind: "failed";
      steps: readonly ExecutionStep[];
      failedStep?: FailedStep;
      error: SerializedError;
    }>;

export type PersistedMaterialiseOutcome = PersistedOutcomeEnvelope<
  typeof MATERIALISE_OUTCOME_CONTRACT,
  SerializedMaterialiseOutcome
>;

export type SerializedReplayOutcome =
  | Readonly<{
      kind: "completed";
      steps: readonly TakenStep[];
      result: MaterialisationResult;
    }>
  | Readonly<{
      kind: "failed";
      steps: readonly TakenStep[];
      failedStep?: FailedStep;
      error: SerializedError;
    }>;

export type PersistedReplayOutcome = PersistedOutcomeEnvelope<
  typeof REPLAY_OUTCOME_CONTRACT,
  SerializedReplayOutcome
> &
  Readonly<{
    /** Path to the separate reusable Materialisation document targeted by this replay. */
    materialisationPath?: string;
  }>;

export type PersistedOutcome =
  | PersistedLiveExecutionOutcome
  | PersistedMaterialiseOutcome
  | PersistedReplayOutcome;

// --- Shared Encoding ---

export function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    return Object.freeze({
      name: error.name || "Error",
      message: error.message,
    });
  }
  return Object.freeze({
    name: "Error",
    message: String(error),
  });
}

export function runIdentityOf(
  run: Pick<
    Run,
    "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
  >,
): OutcomeRunIdentity {
  return Object.freeze({
    runId: run.id,
    test: run.test,
    journey: run.journey,
    ...(run.caseId !== undefined && { caseId: run.caseId }),
    executor: run.executor,
    inputMode: run.inputMode,
    declaredChecks: [...run.checks],
  });
}

function encodeEnvelope<ContractId extends DataContractId, SemanticOutcome>(
  contract: ContractId,
  scope: ExecutionScope,
  run: OutcomeRunIdentity,
  session: PersistedSessionState<SemanticOutcome>,
  options?: Readonly<{
    lifecycleErrors?: readonly string[];
    operationalError?: unknown;
  }>,
): PersistedOutcomeEnvelope<ContractId, SemanticOutcome> {
  return {
    contract,
    version: 1,
    suiteExecution: scope.suiteExecution,
    scope: scope.id,
    run,
    session,
    ...(options?.lifecycleErrors?.length && {
      lifecycleErrors: [...options.lifecycleErrors],
    }),
    ...(options?.operationalError !== undefined && {
      operationalError: serializeError(options.operationalError),
    }),
  };
}

export function encodeLiveExecutionOutcome(
  scope: ExecutionScope,
  run: OutcomeRunIdentity,
  session: SessionResult<ExecutionOutcome>,
  operationalError?: unknown,
): PersistedLiveExecutionOutcome {
  const sessionState: PersistedSessionState<SerializedLiveOutcome> =
    session.kind === "failed"
      ? { kind: "failed", error: serializeError(session.error) }
      : {
          kind: "completed",
          outcome:
            session.result.kind === "completed"
              ? {
                  kind: "completed",
                  steps: session.result.steps,
                  summary: session.result.summary,
                }
              : {
                  kind: "failed",
                  steps: session.result.steps,
                  ...(session.result.failedStep !== undefined && {
                    failedStep: session.result.failedStep,
                  }),
                  error: serializeError(session.result.error),
                },
        };
  return encodeEnvelope(
    LIVE_EXECUTION_OUTCOME_CONTRACT,
    scope,
    run,
    sessionState,
    {
      ...(session.lifecycleErrors?.length && {
        lifecycleErrors: session.lifecycleErrors,
      }),
      ...(operationalError !== undefined && { operationalError }),
    },
  );
}

export function encodeLiveExecutionNotStarted(
  scope: ExecutionScope,
  run: OutcomeRunIdentity,
  error: unknown,
): PersistedLiveExecutionOutcome {
  return encodeEnvelope(LIVE_EXECUTION_OUTCOME_CONTRACT, scope, run, {
    kind: "not-started",
    error: serializeError(error),
  });
}

export function encodeMaterialiseOutcome(
  scope: ExecutionScope,
  run: OutcomeRunIdentity,
  session: SessionResult<MaterialiseOutcome>,
  options?: Readonly<{
    materialisationPath?: string;
    operationalError?: unknown;
  }>,
): PersistedMaterialiseOutcome {
  const sessionState: PersistedSessionState<SerializedMaterialiseOutcome> =
    session.kind === "failed"
      ? { kind: "failed", error: serializeError(session.error) }
      : {
          kind: "completed",
          outcome:
            session.result.kind === "completed"
              ? {
                  kind: "completed",
                  steps: session.result.steps,
                  ...(options?.materialisationPath !== undefined && {
                    materialisationPath: options.materialisationPath,
                  }),
                }
              : {
                  kind: "failed",
                  steps: session.result.steps,
                  ...(session.result.failedStep !== undefined && {
                    failedStep: session.result.failedStep,
                  }),
                  error: serializeError(session.result.error),
                },
        };
  return encodeEnvelope(
    MATERIALISE_OUTCOME_CONTRACT,
    scope,
    run,
    sessionState,
    {
      ...(session.lifecycleErrors?.length && {
        lifecycleErrors: session.lifecycleErrors,
      }),
      ...(options?.operationalError !== undefined && {
        operationalError: options.operationalError,
      }),
    },
  );
}

export function encodeMaterialiseNotStarted(
  scope: ExecutionScope,
  run: OutcomeRunIdentity,
  error: unknown,
): PersistedMaterialiseOutcome {
  return encodeEnvelope(MATERIALISE_OUTCOME_CONTRACT, scope, run, {
    kind: "not-started",
    error: serializeError(error),
  });
}

export function encodeReplayOutcome(
  scope: ExecutionScope,
  run: OutcomeRunIdentity,
  session: SessionResult<MaterialisationOutcome>,
  options?: Readonly<{
    materialisationPath?: string;
    operationalError?: unknown;
  }>,
): PersistedReplayOutcome {
  const sessionState: PersistedSessionState<SerializedReplayOutcome> =
    session.kind === "failed"
      ? { kind: "failed", error: serializeError(session.error) }
      : {
          kind: "completed",
          outcome:
            session.result.kind === "completed"
              ? {
                  kind: "completed",
                  steps: session.result.steps,
                  result: session.result.result,
                }
              : {
                  kind: "failed",
                  steps: session.result.steps,
                  ...(session.result.failedStep !== undefined && {
                    failedStep: session.result.failedStep,
                  }),
                  error: serializeError(session.result.error),
                },
        };
  return {
    ...encodeEnvelope(REPLAY_OUTCOME_CONTRACT, scope, run, sessionState, {
      ...(session.lifecycleErrors?.length && {
        lifecycleErrors: session.lifecycleErrors,
      }),
      ...(options?.operationalError !== undefined && {
        operationalError: options.operationalError,
      }),
    }),
    ...(options?.materialisationPath !== undefined && {
      materialisationPath: options.materialisationPath,
    }),
  };
}

export function encodeReplayNotStarted(
  scope: ExecutionScope,
  run: OutcomeRunIdentity,
  error: unknown,
  materialisationPath?: string,
): PersistedReplayOutcome {
  return {
    ...encodeEnvelope(REPLAY_OUTCOME_CONTRACT, scope, run, {
      kind: "not-started",
      error: serializeError(error),
    }),
    ...(materialisationPath !== undefined && { materialisationPath }),
  };
}

// --- Shared Fail-Closed Decoding ---

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  return value;
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${label} must be a non-empty string`);
  return value;
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  return requireString(value, label);
}

function requireStringArray(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value.map((item, i) => requireString(item, `${label}[${i}]`));
}

function decodeSerializedError(value: unknown, label: string): SerializedError {
  const record = requireRecord(value, label);
  return {
    name: requireNonEmptyString(record.name, `${label}.name`),
    message: requireString(record.message, `${label}.message`),
  };
}

function decodeRunIdentity(value: unknown, label: string): OutcomeRunIdentity {
  const record = requireRecord(value, label);
  const caseId =
    record.caseId !== undefined
      ? requireNonEmptyString(record.caseId, `${label}.caseId`)
      : undefined;
  return {
    runId: requireNonEmptyString(record.runId, `${label}.runId`),
    test: requireNonEmptyString(record.test, `${label}.test`),
    journey: requireNonEmptyString(record.journey, `${label}.journey`),
    ...(caseId !== undefined && { caseId }),
    executor: requireNonEmptyString(record.executor, `${label}.executor`),
    inputMode: requireNonEmptyString(record.inputMode, `${label}.inputMode`),
    declaredChecks: requireStringArray(
      record.declaredChecks,
      `${label}.declaredChecks`,
    ),
  };
}

function decodePerformedAction(value: unknown, label: string): PerformedAction {
  const record = requireRecord(value, label);
  const role = optionalString(record.role, `${label}.role`);
  const name = optionalString(record.name, `${label}.name`);
  const actionValue = optionalString(record.value, `${label}.value`);
  const detail = optionalString(record.detail, `${label}.detail`);
  return {
    kind: requireNonEmptyString(record.kind, `${label}.kind`),
    ...(role !== undefined && { role }),
    ...(name !== undefined && { name }),
    ...(actionValue !== undefined && { value: actionValue }),
    ...(detail !== undefined && { detail }),
  };
}

function decodeCanonicalFailure(
  value: unknown,
  label: string,
): CanonicalFailure {
  const record = requireRecord(value, label);
  if (
    typeof record.stepIndex !== "number" ||
    !Number.isInteger(record.stepIndex) ||
    record.stepIndex < 0
  )
    throw new Error(`${label}.stepIndex must be a non-negative integer`);
  return {
    stepIndex: record.stepIndex,
    relationship: requireNonEmptyString(
      record.relationship,
      `${label}.relationship`,
    ),
    message: requireString(record.message, `${label}.message`),
  };
}

function decodeCheckResult(value: unknown, label: string): CheckResult {
  const record = requireRecord(value, label);
  if (record.status !== "passed" && record.status !== "failed")
    throw new Error(`${label}.status must be 'passed' or 'failed'`);
  const message = optionalString(record.message, `${label}.message`);
  return {
    checkId: requireNonEmptyString(record.checkId, `${label}.checkId`),
    kind: requireNonEmptyString(record.kind, `${label}.kind`),
    status: record.status,
    ...(message !== undefined && { message }),
  };
}

function decodeLocator(value: unknown, label: string): Locator {
  const record = requireRecord(value, label);
  const locator = requireNonEmptyString(record.locator, `${label}.locator`);
  const unique = record.unique === true ? true : undefined;
  if (record.unique !== undefined && record.unique !== true)
    throw new Error(`${label}.unique must be true when present`);
  if (!Array.isArray(record.within))
    throw new Error(`${label}.within must be an array`);
  const within = record.within.map((item, i) =>
    decodeLocator(item, `${label}.within[${i}]`),
  );

  if (record.kind === "accessible") {
    const featuresRecord = requireRecord(record.features, `${label}.features`);
    const features: Record<string, string> = {};
    for (const [key, val] of Object.entries(featuresRecord))
      features[key] = requireString(val, `${label}.features.${key}`);
    if (!Array.isArray(record.relations))
      throw new Error(`${label}.relations must be an array`);
    const relations = record.relations.map((item, i) => {
      const rel = requireRecord(item, `${label}.relations[${i}]`);
      return {
        type: requireNonEmptyString(rel.type, `${label}.relations[${i}].type`),
        target: decodeLocator(rel.target, `${label}.relations[${i}].target`),
      };
    });
    const role = optionalString(record.role, `${label}.role`);
    const name = optionalString(record.name, `${label}.name`);
    const description = optionalString(
      record.description,
      `${label}.description`,
    );
    const decoded: AccessibleLocator = {
      kind: "accessible",
      locator,
      ...(unique !== undefined && { unique }),
      ...(role !== undefined && { role }),
      ...(name !== undefined && { name }),
      ...(description !== undefined && { description }),
      features,
      relations,
      within,
    };
    return decoded;
  }

  if (record.kind === "custom") {
    const extensions = requireRecord(record.extensions, `${label}.extensions`);
    const decoded: CustomLocator = {
      kind: "custom",
      locator,
      ...(unique !== undefined && { unique }),
      extensions,
      within,
    };
    return decoded;
  }

  throw new Error(`${label}.kind must be 'accessible' or 'custom'`);
}

function decodeExpectation(value: unknown, label: string): Expectation {
  const record = requireRecord(value, label);
  if (!Array.isArray(record.locators) || !record.locators.length)
    throw new Error(`${label}.locators must be a non-empty array`);
  const locators = record.locators.map((item, i) =>
    decodeLocator(item, `${label}.locators[${i}]`),
  );
  if (
    record.count !== undefined &&
    (typeof record.count !== "number" ||
      !Number.isInteger(record.count) ||
      record.count < 0)
  )
    throw new Error(`${label}.count must be a non-negative integer`);
  if (record.absent !== undefined && record.absent !== true)
    throw new Error(`${label}.absent must be true when present`);
  let inside: readonly Locator[] | undefined;
  if (record.inside !== undefined) {
    if (!Array.isArray(record.inside))
      throw new Error(`${label}.inside must be an array`);
    inside = record.inside.map((item, i) =>
      decodeLocator(item, `${label}.inside[${i}]`),
    );
  }
  return {
    subject: requireNonEmptyString(record.subject, `${label}.subject`),
    locators,
    ...(record.count !== undefined && { count: record.count }),
    ...(inside !== undefined && { inside }),
    ...(record.absent === true && { absent: true }),
  };
}

function decodePhysicalStep(value: unknown, label: string): PhysicalStep {
  const record = requireRecord(value, label);
  let target: readonly Locator[] | undefined;
  if (record.target !== undefined) {
    if (!Array.isArray(record.target))
      throw new Error(`${label}.target must be an array`);
    target = record.target.map((item, i) =>
      decodeLocator(item, `${label}.target[${i}]`),
    );
  }
  const params =
    record.params !== undefined
      ? requireRecord(record.params, `${label}.params`)
      : undefined;
  return {
    kind: requireNonEmptyString(record.kind, `${label}.kind`),
    ...(target !== undefined && { target }),
    ...(params !== undefined && { params }),
  };
}

function decodeRecordedInteraction(
  value: unknown,
  label: string,
): RecordedInteraction {
  const record = requireRecord(value, label);
  if (!Array.isArray(record.steps))
    throw new Error(`${label}.steps must be an array`);
  return {
    inputMode: requireNonEmptyString(record.inputMode, `${label}.inputMode`),
    steps: record.steps.map((item, i) =>
      decodePhysicalStep(item, `${label}.steps[${i}]`),
    ),
  };
}

function decodeRelationshipMaterialisation(
  value: unknown,
  label: string,
): RelationshipMaterialisation {
  const record = requireRecord(value, label);
  if (!Array.isArray(record.before))
    throw new Error(`${label}.before must be an array`);
  if (!Array.isArray(record.after))
    throw new Error(`${label}.after must be an array`);
  const source =
    record.source !== undefined
      ? requireNonEmptyString(record.source, `${label}.source`)
      : undefined;
  if (
    record.direction !== undefined &&
    record.direction !== "forward" &&
    record.direction !== "backward"
  )
    throw new Error(`${label}.direction must be 'forward' or 'backward'`);
  if (record.temporary !== undefined && record.temporary !== true)
    throw new Error(`${label}.temporary must be true when present`);
  const assumed =
    record.assumed !== undefined
      ? requireStringArray(record.assumed, `${label}.assumed`)
      : undefined;
  let effect: RelationshipMaterialisation["effect"];
  if (record.effect !== undefined) {
    const eff = requireRecord(record.effect, `${label}.effect`);
    const id = requireNonEmptyString(eff.id, `${label}.effect.id`);
    if (eff.standing === "unverified") {
      effect = { id, standing: "unverified" };
    } else if (eff.standing === "verified") {
      if (!Array.isArray(eff.expectations))
        throw new Error(`${label}.effect.expectations must be an array`);
      effect = {
        id,
        standing: "verified",
        expectations: eff.expectations.map((item, i) =>
          decodeExpectation(item, `${label}.effect.expectations[${i}]`),
        ),
      };
    } else {
      throw new Error(
        `${label}.effect.standing must be 'verified' or 'unverified'`,
      );
    }
  }
  return {
    relationship: requireNonEmptyString(
      record.relationship,
      `${label}.relationship`,
    ),
    ...(source !== undefined && { source }),
    destination: requireNonEmptyString(
      record.destination,
      `${label}.destination`,
    ),
    ...(record.direction !== undefined && { direction: record.direction }),
    before: record.before.map((item, i) =>
      decodeExpectation(item, `${label}.before[${i}]`),
    ),
    ...(record.interaction !== undefined && {
      interaction: decodeRecordedInteraction(
        record.interaction,
        `${label}.interaction`,
      ),
    }),
    ...(record.fallback !== undefined && {
      fallback: decodeRecordedInteraction(record.fallback, `${label}.fallback`),
    }),
    after: record.after.map((item, i) =>
      decodeExpectation(item, `${label}.after[${i}]`),
    ),
    ...(record.temporary === true && { temporary: true }),
    ...(assumed !== undefined && { assumed }),
    ...(effect !== undefined && { effect }),
  };
}

function decodeTakenStep(value: unknown, label: string): TakenStep {
  const record = requireRecord(value, label);
  if (!Array.isArray(record.performed))
    throw new Error(`${label}.performed must be an array`);
  const canonicalFailure =
    record.canonicalFailure !== undefined
      ? decodeCanonicalFailure(
          record.canonicalFailure,
          `${label}.canonicalFailure`,
        )
      : undefined;
  const checks =
    record.checks !== undefined
      ? (() => {
          if (!Array.isArray(record.checks))
            throw new Error(`${label}.checks must be an array`);
          return record.checks.map((item, i) =>
            decodeCheckResult(item, `${label}.checks[${i}]`),
          );
        })()
      : undefined;
  return {
    relationship: requireNonEmptyString(
      record.relationship,
      `${label}.relationship`,
    ),
    performed: record.performed.map((item, i) =>
      decodePerformedAction(item, `${label}.performed[${i}]`),
    ),
    ...(canonicalFailure !== undefined && { canonicalFailure }),
    ...(checks !== undefined && { checks }),
  };
}

function decodeExecutionStep(value: unknown, label: string): ExecutionStep {
  const record = requireRecord(value, label);
  const taken = decodeTakenStep(record, label);
  const materialisation =
    record.materialisation !== undefined
      ? decodeRelationshipMaterialisation(
          record.materialisation,
          `${label}.materialisation`,
        )
      : undefined;
  return {
    ...taken,
    outcome: requireString(record.outcome, `${label}.outcome`),
    trace: requireString(record.trace, `${label}.trace`),
    ...(materialisation !== undefined && { materialisation }),
  };
}

function decodeFailedStep(value: unknown, label: string): FailedStep {
  const record = requireRecord(value, label);
  if (
    typeof record.stepIndex !== "number" ||
    !Number.isInteger(record.stepIndex) ||
    record.stepIndex < 0
  )
    throw new Error(`${label}.stepIndex must be a non-negative integer`);
  if (!Array.isArray(record.performed))
    throw new Error(`${label}.performed must be an array`);
  const canonicalFailure =
    record.canonicalFailure !== undefined
      ? decodeCanonicalFailure(
          record.canonicalFailure,
          `${label}.canonicalFailure`,
        )
      : undefined;
  return {
    stepIndex: record.stepIndex,
    relationship: requireNonEmptyString(
      record.relationship,
      `${label}.relationship`,
    ),
    performed: record.performed.map((item, i) =>
      decodePerformedAction(item, `${label}.performed[${i}]`),
    ),
    ...(canonicalFailure !== undefined && { canonicalFailure }),
  };
}

function decodeMaterialisationResult(
  value: unknown,
  label: string,
): MaterialisationResult {
  const record = requireRecord(value, label);
  if (!Array.isArray(record.checks))
    throw new Error(`${label}.checks must be an array`);
  if (!Array.isArray(record.canonicalFailures))
    throw new Error(`${label}.canonicalFailures must be an array`);
  return {
    unverified: requireStringArray(record.unverified, `${label}.unverified`),
    assumed: requireStringArray(record.assumed, `${label}.assumed`),
    checks: record.checks.map((item, i) =>
      decodeCheckResult(item, `${label}.checks[${i}]`),
    ),
    canonicalFailures: record.canonicalFailures.map((item, i) =>
      decodeCanonicalFailure(item, `${label}.canonicalFailures[${i}]`),
    ),
  };
}

function decodeEnvelope<ContractId extends DataContractId, SemanticOutcome>(
  raw: unknown,
  expectedContract: ContractId,
  decodeOutcome: (value: unknown, label: string) => SemanticOutcome,
): Readonly<{
  envelope: PersistedOutcomeEnvelope<ContractId, SemanticOutcome>;
  record: Record<string, unknown>;
}> {
  const record = requireRecord(raw, expectedContract);
  if (record.contract !== expectedContract)
    throw new Error(
      `Unsupported outcome contract: ${String(record.contract)} (expected ${expectedContract})`,
    );
  if (record.version !== 1)
    throw new Error(
      `Unsupported ${expectedContract} version: ${String(record.version)} (expected 1)`,
    );
  const suiteExecution = requireNonEmptyString(
    record.suiteExecution,
    `${expectedContract}.suiteExecution`,
  );
  const scope = requireNonEmptyString(
    record.scope,
    `${expectedContract}.scope`,
  );
  const run = decodeRunIdentity(record.run, `${expectedContract}.run`);
  const sessionRecord = requireRecord(
    record.session,
    `${expectedContract}.session`,
  );
  let session: PersistedSessionState<SemanticOutcome>;
  if (sessionRecord.kind === "completed") {
    session = {
      kind: "completed",
      outcome: decodeOutcome(
        sessionRecord.outcome,
        `${expectedContract}.session.outcome`,
      ),
    };
  } else if (
    sessionRecord.kind === "failed" ||
    sessionRecord.kind === "not-started"
  ) {
    session = {
      kind: sessionRecord.kind,
      error: decodeSerializedError(
        sessionRecord.error,
        `${expectedContract}.session.error`,
      ),
    };
  } else {
    throw new Error(
      `${expectedContract}.session.kind must be 'completed', 'failed', or 'not-started'`,
    );
  }
  const lifecycleErrors =
    record.lifecycleErrors !== undefined
      ? requireStringArray(
          record.lifecycleErrors,
          `${expectedContract}.lifecycleErrors`,
        )
      : undefined;
  const operationalError =
    record.operationalError !== undefined
      ? decodeSerializedError(
          record.operationalError,
          `${expectedContract}.operationalError`,
        )
      : undefined;
  return {
    record,
    envelope: {
      contract: expectedContract,
      version: 1,
      suiteExecution,
      scope,
      run,
      session,
      ...(lifecycleErrors !== undefined && { lifecycleErrors }),
      ...(operationalError !== undefined && { operationalError }),
    },
  };
}

export function decodeLiveExecutionOutcome(
  raw: unknown,
): PersistedLiveExecutionOutcome {
  return decodeEnvelope(
    raw,
    LIVE_EXECUTION_OUTCOME_CONTRACT,
    (value, label): SerializedLiveOutcome => {
      const record = requireRecord(value, label);
      if (!Array.isArray(record.steps))
        throw new Error(`${label}.steps must be an array`);
      const steps = record.steps.map((item, i) =>
        decodeExecutionStep(item, `${label}.steps[${i}]`),
      );
      if (record.kind === "completed") {
        return {
          kind: "completed",
          steps,
          summary: requireString(record.summary, `${label}.summary`),
        };
      }
      if (record.kind === "failed") {
        const failedStep =
          record.failedStep !== undefined
            ? decodeFailedStep(record.failedStep, `${label}.failedStep`)
            : undefined;
        return {
          kind: "failed",
          steps,
          ...(failedStep !== undefined && { failedStep }),
          error: decodeSerializedError(record.error, `${label}.error`),
        };
      }
      throw new Error(`${label}.kind must be 'completed' or 'failed'`);
    },
  ).envelope;
}

export function decodeMaterialiseOutcome(
  raw: unknown,
): PersistedMaterialiseOutcome {
  return decodeEnvelope(
    raw,
    MATERIALISE_OUTCOME_CONTRACT,
    (value, label): SerializedMaterialiseOutcome => {
      const record = requireRecord(value, label);
      if (!Array.isArray(record.steps))
        throw new Error(`${label}.steps must be an array`);
      const steps = record.steps.map((item, i) =>
        decodeExecutionStep(item, `${label}.steps[${i}]`),
      );
      if (record.kind === "completed") {
        const materialisationPath =
          record.materialisationPath !== undefined
            ? requireNonEmptyString(
                record.materialisationPath,
                `${label}.materialisationPath`,
              )
            : undefined;
        return {
          kind: "completed",
          steps,
          ...(materialisationPath !== undefined && { materialisationPath }),
        };
      }
      if (record.kind === "failed") {
        const failedStep =
          record.failedStep !== undefined
            ? decodeFailedStep(record.failedStep, `${label}.failedStep`)
            : undefined;
        return {
          kind: "failed",
          steps,
          ...(failedStep !== undefined && { failedStep }),
          error: decodeSerializedError(record.error, `${label}.error`),
        };
      }
      throw new Error(`${label}.kind must be 'completed' or 'failed'`);
    },
  ).envelope;
}

export function decodeReplayOutcome(raw: unknown): PersistedReplayOutcome {
  const { envelope, record } = decodeEnvelope(
    raw,
    REPLAY_OUTCOME_CONTRACT,
    (value, label): SerializedReplayOutcome => {
      const outcomeRecord = requireRecord(value, label);
      if (!Array.isArray(outcomeRecord.steps))
        throw new Error(`${label}.steps must be an array`);
      const steps = outcomeRecord.steps.map((item, i) =>
        decodeTakenStep(item, `${label}.steps[${i}]`),
      );
      if (outcomeRecord.kind === "completed") {
        return {
          kind: "completed",
          steps,
          result: decodeMaterialisationResult(
            outcomeRecord.result,
            `${label}.result`,
          ),
        };
      }
      if (outcomeRecord.kind === "failed") {
        const failedStep =
          outcomeRecord.failedStep !== undefined
            ? decodeFailedStep(outcomeRecord.failedStep, `${label}.failedStep`)
            : undefined;
        return {
          kind: "failed",
          steps,
          ...(failedStep !== undefined && { failedStep }),
          error: decodeSerializedError(outcomeRecord.error, `${label}.error`),
        };
      }
      throw new Error(`${label}.kind must be 'completed' or 'failed'`);
    },
  );
  const materialisationPath =
    record.materialisationPath !== undefined
      ? requireNonEmptyString(
          record.materialisationPath,
          `${REPLAY_OUTCOME_CONTRACT}.materialisationPath`,
        )
      : undefined;
  return {
    ...envelope,
    ...(materialisationPath !== undefined && { materialisationPath }),
  };
}

export function decodePersistedOutcome(raw: unknown): PersistedOutcome {
  const record = requireRecord(raw, "outcome");
  switch (record.contract) {
    case LIVE_EXECUTION_OUTCOME_CONTRACT:
      return decodeLiveExecutionOutcome(raw);
    case MATERIALISE_OUTCOME_CONTRACT:
      return decodeMaterialiseOutcome(raw);
    case REPLAY_OUTCOME_CONTRACT:
      return decodeReplayOutcome(raw);
    default:
      throw new Error(
        `Unsupported Mesh outcome contract: ${String(record.contract)}`,
      );
  }
}
