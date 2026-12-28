// Distinct versioned persisted outcome contracts composing host scope/run identity
// with execution-model's authoritative domain outcome types and JSON Schemas.
import {
  assertJsonSchema,
  executionOutcomeSchemaDefs,
  type DataContractId,
  type ExecutionOutcome,
  type JsonSchema,
  type MaterialisationOutcome,
  type MaterialiseOutcome,
  type SerializedError,
  type SerializedExecutionOutcome,
  type SerializedMaterialiseOutcome,
  type SerializedReplayOutcome,
  type SessionResult,
} from "@ux-app-patterns/execution-model";
import type { RunDescriptor } from "../report.ts";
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

export type OutcomeRun = RunDescriptor & Readonly<{ runId: RunId }>;

export type PersistedSession<Outcome> =
  | Readonly<{ kind: "completed"; outcome: Outcome }>
  | Readonly<{ kind: "failed"; error: SerializedError }>
  | Readonly<{ kind: "not-started"; error: SerializedError }>;

type OutcomeEnvelope<ContractId extends DataContractId, Outcome> = Readonly<{
  contract: ContractId;
  version: 1;
  suiteExecution: SuiteExecutionId;
  scope: ExecutionScopeId;
  run: OutcomeRun;
  session: PersistedSession<Outcome>;
  lifecycleErrors?: readonly string[];
}>;

export type PersistedLiveExecutionOutcome = OutcomeEnvelope<
  typeof LIVE_EXECUTION_OUTCOME_CONTRACT,
  SerializedExecutionOutcome
>;

export type PersistedMaterialiseOutcome = OutcomeEnvelope<
  typeof MATERIALISE_OUTCOME_CONTRACT,
  SerializedMaterialiseOutcome
>;

export type PersistedReplayOutcome = OutcomeEnvelope<
  typeof REPLAY_OUTCOME_CONTRACT,
  SerializedReplayOutcome
> &
  Readonly<{ materialisationPath?: string }>;

export type PersistedOutcome =
  | PersistedLiveExecutionOutcome
  | PersistedMaterialiseOutcome
  | PersistedReplayOutcome;

function buildOutcomeSchema(
  contractId: DataContractId,
  outcomeRef: string,
  extraProperties: Readonly<Record<string, JsonSchema>> = {},
): JsonSchema {
  return Object.freeze({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: contractId,
    type: "object",
    required: [
      "contract",
      "version",
      "suiteExecution",
      "scope",
      "run",
      "session",
    ],
    additionalProperties: false,
    $defs: {
      ...executionOutcomeSchemaDefs,
      OutcomeRun: {
        type: "object",
        required: [
          "runId",
          "test",
          "journey",
          "executor",
          "inputMode",
          "checks",
        ],
        additionalProperties: false,
        properties: {
          runId: { type: "string", minLength: 1 },
          test: { type: "string", minLength: 1 },
          journey: { type: "string", minLength: 1 },
          caseId: { type: "string", minLength: 1 },
          executor: { type: "string", minLength: 1 },
          inputMode: { type: "string", minLength: 1 },
          checks: { type: "array", items: { type: "string" } },
        },
      },
    },
    properties: {
      contract: { const: contractId },
      version: { const: 1 },
      suiteExecution: { type: "string", minLength: 1 },
      scope: { type: "string", minLength: 1 },
      run: { $ref: "#/$defs/OutcomeRun" },
      session: {
        oneOf: [
          {
            type: "object",
            required: ["kind", "outcome"],
            additionalProperties: false,
            properties: {
              kind: { const: "completed" },
              outcome: { $ref: outcomeRef },
            },
          },
          {
            type: "object",
            required: ["kind", "error"],
            additionalProperties: false,
            properties: {
              kind: { enum: ["failed", "not-started"] },
              error: { $ref: "#/$defs/SerializedError" },
            },
          },
        ],
      },
      lifecycleErrors: { type: "array", items: { type: "string" } },
      ...extraProperties,
    },
  });
}

export const liveExecutionOutcomeSchema: JsonSchema = buildOutcomeSchema(
  LIVE_EXECUTION_OUTCOME_CONTRACT,
  "#/$defs/ExecutionOutcome",
);

export const materialiseOutcomeSchema: JsonSchema = buildOutcomeSchema(
  MATERIALISE_OUTCOME_CONTRACT,
  "#/$defs/MaterialiseOutcome",
);

export const replayOutcomeSchema: JsonSchema = buildOutcomeSchema(
  REPLAY_OUTCOME_CONTRACT,
  "#/$defs/ReplayOutcome",
  { materialisationPath: { type: "string", minLength: 1 } },
);

const outcomeSchemas: Readonly<Record<string, JsonSchema>> = {
  [LIVE_EXECUTION_OUTCOME_CONTRACT]: liveExecutionOutcomeSchema,
  [MATERIALISE_OUTCOME_CONTRACT]: materialiseOutcomeSchema,
  [REPLAY_OUTCOME_CONTRACT]: replayOutcomeSchema,
};

function toSerializedError(cause: unknown): SerializedError {
  return cause instanceof Error
    ? { name: cause.name || "Error", message: cause.message }
    : { name: "Error", message: String(cause) };
}

function outcomeRunOf(
  run: Pick<
    Run,
    "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
  >,
): OutcomeRun {
  return {
    runId: run.id,
    test: run.test,
    journey: run.journey,
    ...(run.caseId !== undefined && { caseId: run.caseId }),
    executor: run.executor,
    inputMode: run.inputMode,
    checks: [...run.checks],
  };
}

function toPersistedSession<T, S>(
  session: SessionResult<T>,
  project: (value: T) => S,
): PersistedSession<S> {
  return session.kind === "failed"
    ? { kind: "failed", error: toSerializedError(session.error) }
    : { kind: "completed", outcome: project(session.result) };
}

export function serializeLiveOutcome(
  scope: ExecutionScope,
  run: Pick<
    Run,
    "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
  >,
  session: SessionResult<ExecutionOutcome>,
): PersistedLiveExecutionOutcome {
  return {
    contract: LIVE_EXECUTION_OUTCOME_CONTRACT,
    version: 1,
    suiteExecution: scope.suiteExecution,
    scope: scope.id,
    run: outcomeRunOf(run),
    session: toPersistedSession(session, (result) =>
      result.kind === "completed"
        ? result
        : {
            kind: "failed",
            steps: result.steps,
            ...(result.failedStep !== undefined && {
              failedStep: result.failedStep,
            }),
            error: toSerializedError(result.error),
          },
    ),
    ...(session.lifecycleErrors?.length && {
      lifecycleErrors: [...session.lifecycleErrors],
    }),
  };
}

export function serializeMaterialiseOutcome(
  scope: ExecutionScope,
  run: Pick<
    Run,
    "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
  >,
  session: SessionResult<MaterialiseOutcome>,
): PersistedMaterialiseOutcome {
  return {
    contract: MATERIALISE_OUTCOME_CONTRACT,
    version: 1,
    suiteExecution: scope.suiteExecution,
    scope: scope.id,
    run: outcomeRunOf(run),
    session: toPersistedSession(session, (result) =>
      result.kind === "completed"
        ? { kind: "completed", steps: result.steps }
        : {
            kind: "failed",
            steps: result.steps,
            ...(result.failedStep !== undefined && {
              failedStep: result.failedStep,
            }),
            error: toSerializedError(result.error),
          },
    ),
    ...(session.lifecycleErrors?.length && {
      lifecycleErrors: [...session.lifecycleErrors],
    }),
  };
}

export function serializeReplayOutcome(
  scope: ExecutionScope,
  run: Pick<
    Run,
    "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
  >,
  session: SessionResult<MaterialisationOutcome>,
  materialisationPath?: string,
): PersistedReplayOutcome {
  return {
    contract: REPLAY_OUTCOME_CONTRACT,
    version: 1,
    suiteExecution: scope.suiteExecution,
    scope: scope.id,
    run: outcomeRunOf(run),
    session: toPersistedSession(session, (result) =>
      result.kind === "completed"
        ? result
        : {
            kind: "failed",
            steps: result.steps,
            ...(result.failedStep !== undefined && {
              failedStep: result.failedStep,
            }),
            error: toSerializedError(result.error),
          },
    ),
    ...(session.lifecycleErrors?.length && {
      lifecycleErrors: [...session.lifecycleErrors],
    }),
    ...(materialisationPath !== undefined && { materialisationPath }),
  };
}

export function serializeNotStartedOutcome(
  contract:
    | typeof LIVE_EXECUTION_OUTCOME_CONTRACT
    | typeof MATERIALISE_OUTCOME_CONTRACT
    | typeof REPLAY_OUTCOME_CONTRACT,
  scope: ExecutionScope,
  run: Pick<
    Run,
    "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
  >,
  error: unknown,
  materialisationPath?: string,
): PersistedOutcome {
  const base = {
    version: 1 as const,
    suiteExecution: scope.suiteExecution,
    scope: scope.id,
    run: outcomeRunOf(run),
    session: {
      kind: "not-started" as const,
      error: toSerializedError(error),
    },
  };
  if (contract === REPLAY_OUTCOME_CONTRACT) {
    return {
      ...base,
      contract,
      ...(materialisationPath !== undefined && { materialisationPath }),
    };
  }
  return { ...base, contract };
}

export function decodePersistedOutcome(raw: unknown): PersistedOutcome {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error("Persisted outcome must be a JSON object");
  const contract = (raw as Record<string, unknown>).contract;
  const schema =
    typeof contract === "string" && Object.hasOwn(outcomeSchemas, contract)
      ? outcomeSchemas[contract]
      : undefined;
  if (!schema)
    throw new Error(`Unsupported Mesh outcome contract: ${String(contract)}`);
  assertJsonSchema(schema, raw, contract as string);
  return raw as PersistedOutcome;
}
