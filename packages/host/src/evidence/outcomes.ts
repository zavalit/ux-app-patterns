// Versioned persisted outcome contracts derived from execution-model's domain outcomes,
// binding each contract identifier to its generated Draft-07 JSON Schema validator.
import { Ajv, type ValidateFunction } from "ajv";
import type {
  ExecutionOutcome,
  MaterialisationOutcome,
  MaterialiseOutcome,
  SerializedError,
  SessionResult,
} from "@ux-app-patterns/execution-model";
import type { RunDescriptor } from "../report.ts";
import type {
  ExecutionScope,
  ExecutionScopeId,
  Run,
  RunId,
  SuiteExecutionId,
} from "../suite.ts";
import type { EvidenceReference } from "./collection.ts";
import { readEvidenceJson, type JsonContract } from "./persistence.ts";
import liveSchema from "./schemas/execution-outcome.schema.json" with { type: "json" };
import materialiseSchema from "./schemas/materialise-outcome.schema.json" with { type: "json" };
import replaySchema from "./schemas/replay-outcome.schema.json" with { type: "json" };

export const LIVE_EXECUTION_OUTCOME_CONTRACT =
  "mesh/execution-outcome/v1" as const;
export const MATERIALISE_OUTCOME_CONTRACT =
  "mesh/materialise-outcome/v1" as const;
export const REPLAY_OUTCOME_CONTRACT = "mesh/replay-outcome/v1" as const;

export type SessionAttempt<T> =
  | Readonly<{ kind: "session"; session: SessionResult<T> }>
  | Readonly<{ kind: "rejected"; error: Error }>;

export type MaterialisationWrite =
  | Readonly<{ kind: "written"; path: string }>
  | Readonly<{ kind: "failed"; error: Error }>;

/**
 * Completed materialisation requires an explicit reusable-document write outcome;
 * failed materialisations cannot carry a write outcome.
 */
export type PersistedMaterialiseResult =
  | (Extract<MaterialiseOutcome, { kind: "completed" }> &
      Readonly<{ write: MaterialisationWrite }>)
  | Extract<MaterialiseOutcome, { kind: "failed" }>;

type SerializedFailed<T extends { kind: "failed"; error: Error }> = Omit<
  T,
  "error"
> &
  Readonly<{ error: SerializedError }>;

export type SerializedExecutionOutcome =
  | Extract<ExecutionOutcome, { kind: "completed" }>
  | SerializedFailed<Extract<ExecutionOutcome, { kind: "failed" }>>;

export type SerializedMaterialiseOutcome =
  | (Omit<
      Extract<MaterialiseOutcome, { kind: "completed" }>,
      "materialisation"
    > &
      Readonly<{
        /** @minLength 1 */
        materialisationPath?: string;
      }>)
  | SerializedFailed<Extract<MaterialiseOutcome, { kind: "failed" }>>;

export type SerializedReplayOutcome =
  | Extract<MaterialisationOutcome, { kind: "completed" }>
  | SerializedFailed<Extract<MaterialisationOutcome, { kind: "failed" }>>;

type PersistedRun = RunDescriptor & Readonly<{ runId: RunId }>;

type PersistedSession<Outcome> =
  | Readonly<{ kind: "completed"; outcome: Outcome }>
  | Readonly<{ kind: "failed"; error: SerializedError }>
  | Readonly<{ kind: "not-started"; error: SerializedError }>;

type OutcomeEnvelope<Contract extends string, Outcome> = Readonly<{
  contract: Contract;
  version: 1;
  suiteExecution: SuiteExecutionId;
  scope: ExecutionScopeId;
  run: PersistedRun;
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
> &
  Readonly<{ operationalError?: SerializedError }>;

export type PersistedReplayOutcome = OutcomeEnvelope<
  typeof REPLAY_OUTCOME_CONTRACT,
  SerializedReplayOutcome
> &
  Readonly<{
    /** @minLength 1 */
    materialisationPath?: string;
  }>;

export type PersistedOutcome =
  | PersistedLiveExecutionOutcome
  | PersistedMaterialiseOutcome
  | PersistedReplayOutcome;

const ajv = new Ajv({ allErrors: true });

function defineJsonContract<T>(id: string, schema: object): JsonContract<T> {
  const validate: ValidateFunction<T> = ajv.compile<T>(schema);
  return Object.freeze({
    id,
    decode(raw: unknown): T {
      if (!validate(raw))
        throw new Error(`Invalid ${id}: ${ajv.errorsText(validate.errors)}`);
      return raw;
    },
  });
}

export const liveOutcomeContract =
  defineJsonContract<PersistedLiveExecutionOutcome>(
    LIVE_EXECUTION_OUTCOME_CONTRACT,
    liveSchema,
  );

export const materialiseOutcomeContract =
  defineJsonContract<PersistedMaterialiseOutcome>(
    MATERIALISE_OUTCOME_CONTRACT,
    materialiseSchema,
  );

export const replayOutcomeContract = defineJsonContract<PersistedReplayOutcome>(
  REPLAY_OUTCOME_CONTRACT,
  replaySchema,
);

export function decodePersistedOutcome(raw: unknown): PersistedOutcome {
  if (
    typeof raw !== "object" ||
    raw === null ||
    Array.isArray(raw) ||
    !("contract" in raw)
  )
    throw new Error("Persisted outcome must be a JSON object with a contract");
  switch (raw.contract) {
    case LIVE_EXECUTION_OUTCOME_CONTRACT:
      return liveOutcomeContract.decode(raw);
    case MATERIALISE_OUTCOME_CONTRACT:
      return materialiseOutcomeContract.decode(raw);
    case REPLAY_OUTCOME_CONTRACT:
      return replayOutcomeContract.decode(raw);
    default:
      throw new Error(
        `Unsupported Mesh outcome contract: ${String(raw.contract)}`,
      );
  }
}

const serializeError = (error: Error): SerializedError => ({
  name: error.name || "Error",
  message: error.message,
});

const serializeFailed = <T extends Readonly<{ kind: "failed"; error: Error }>>(
  outcome: T,
): SerializedFailed<T> => ({
  ...outcome,
  error: serializeError(outcome.error),
});

type RunMeta = Pick<
  Run,
  "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
>;

function toPersistedRun(run: RunMeta): PersistedRun {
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

function toEnvelope<Contract extends string, T, S>(
  contract: Contract,
  scope: ExecutionScope,
  run: RunMeta,
  attempt: SessionAttempt<T>,
  project: (value: T) => S,
): OutcomeEnvelope<Contract, S> {
  const lifecycleErrors =
    attempt.kind === "session" && attempt.session.lifecycleErrors?.length
      ? [...attempt.session.lifecycleErrors]
      : undefined;
  const session: PersistedSession<S> =
    attempt.kind === "rejected"
      ? { kind: "not-started", error: serializeError(attempt.error) }
      : attempt.session.kind === "failed"
        ? { kind: "failed", error: serializeError(attempt.session.error) }
        : { kind: "completed", outcome: project(attempt.session.result) };
  return {
    contract,
    version: 1,
    suiteExecution: scope.suiteExecution,
    scope: scope.id,
    run: toPersistedRun(run),
    session,
    ...(lifecycleErrors !== undefined && { lifecycleErrors }),
  };
}

export function toLiveOutcome(
  scope: ExecutionScope,
  run: RunMeta,
  attempt: SessionAttempt<ExecutionOutcome>,
): PersistedLiveExecutionOutcome {
  return toEnvelope(
    LIVE_EXECUTION_OUTCOME_CONTRACT,
    scope,
    run,
    attempt,
    (result) =>
      result.kind === "completed" ? result : serializeFailed(result),
  );
}

export function toMaterialiseOutcome(
  scope: ExecutionScope,
  run: RunMeta,
  attempt: SessionAttempt<PersistedMaterialiseResult>,
): PersistedMaterialiseOutcome {
  const operationalError =
    attempt.kind === "session" &&
    attempt.session.kind === "completed" &&
    attempt.session.result.kind === "completed" &&
    attempt.session.result.write.kind === "failed"
      ? serializeError(attempt.session.result.write.error)
      : undefined;
  return {
    ...toEnvelope(
      MATERIALISE_OUTCOME_CONTRACT,
      scope,
      run,
      attempt,
      (result) =>
        result.kind === "completed"
          ? {
              kind: "completed" as const,
              steps: result.steps,
              ...(result.write.kind === "written" && {
                materialisationPath: result.write.path,
              }),
            }
          : serializeFailed(result),
    ),
    ...(operationalError !== undefined && { operationalError }),
  };
}

export function toReplayOutcome(
  scope: ExecutionScope,
  run: RunMeta,
  attempt: SessionAttempt<MaterialisationOutcome>,
  materialisationPath?: string,
): PersistedReplayOutcome {
  return {
    ...toEnvelope(REPLAY_OUTCOME_CONTRACT, scope, run, attempt, (result) =>
      result.kind === "completed" ? result : serializeFailed(result),
    ),
    ...(materialisationPath !== undefined && { materialisationPath }),
  };
}

export function readPersistedOutcome(
  rootDir: string,
  entry: EvidenceReference,
): PersistedOutcome {
  const outcome = decodePersistedOutcome(readEvidenceJson(rootDir, entry));
  if (outcome.contract !== entry.contract)
    throw new Error(
      `Outcome contract mismatch for ${entry.path}: manifest declares ${entry.contract}, file contains ${outcome.contract}`,
    );
  if (outcome.scope !== entry.scope)
    throw new Error(
      `Outcome scope mismatch for ${entry.path}: manifest declares ${entry.scope}, file contains ${outcome.scope}`,
    );
  return outcome;
}
