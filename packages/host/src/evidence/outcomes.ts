// Versioned persisted run and outcome contracts derived from execution-model's domain outcomes,
// binding each contract identifier to its generated Draft-07 JSON Schema validator.
import type {
  ArtifactRef,
  ExecutionOutcome,
  MaterialisationOutcome,
  MaterialiseOutcome,
  SerializedError,
} from "@ux-app-patterns/execution-model";
import type { MaterialiseResult, SessionAttempt } from "../execute.ts";
import type { PreparationEnd } from "../prepare.ts";
import type {
  ConfiguredPreparation,
  ExecutionPhase,
  ExecutionScope,
  ExecutionScopeId,
  Run,
  RunDescriptor,
  RunId,
  SuiteExecutionId,
} from "../suite.ts";
import { defineJsonContract, readJson, type ScopeRecord } from "./contracts.ts";
import type { EvidenceScope } from "./persistence.ts";
import liveSchema from "./schemas/execution-outcome.schema.json" with { type: "json" };
import materialiseSchema from "./schemas/materialise-outcome.schema.json" with { type: "json" };
import preparationOutcomeSchema from "./schemas/preparation-outcome.schema.json" with { type: "json" };
import preparationSchema from "./schemas/preparation.schema.json" with { type: "json" };
import runSchema from "./schemas/run.schema.json" with { type: "json" };
import replaySchema from "./schemas/replay-outcome.schema.json" with { type: "json" };

export const RUN_CONTRACT = "mesh/run/v2" as const;
export const LIVE_EXECUTION_OUTCOME_CONTRACT =
  "mesh/execution-outcome/v3" as const;
export const MATERIALISE_OUTCOME_CONTRACT =
  "mesh/materialise-outcome/v3" as const;
export const REPLAY_OUTCOME_CONTRACT = "mesh/replay-outcome/v3" as const;
export const PREPARATION_CONTRACT = "mesh/preparation/v1" as const;
export const PREPARATION_OUTCOME_CONTRACT =
  "mesh/preparation-outcome/v1" as const;

type SerializedFailed<T extends { kind: "failed"; error: Error }> = Omit<
  T,
  "error"
> &
  Readonly<{ error: SerializedError }>;

export type SerializedExecutionOutcome =
  | Extract<ExecutionOutcome, { kind: "completed" }>
  | SerializedFailed<Extract<ExecutionOutcome, { kind: "failed" }>>;

export type SerializedMaterialisationWrite =
  | Readonly<{
      kind: "written";
      /** @minLength 1 */
      path: string;
    }>
  | Readonly<{ kind: "failed"; error: SerializedError }>;

export type SerializedMaterialiseOutcome =
  | (Omit<
      Extract<MaterialiseOutcome, { kind: "completed" }>,
      "materialisation"
    > &
      Readonly<{ write: SerializedMaterialisationWrite }>)
  | SerializedFailed<Extract<MaterialiseOutcome, { kind: "failed" }>>;

export type SerializedReplayOutcome =
  | Extract<MaterialisationOutcome, { kind: "completed" }>
  | SerializedFailed<Extract<MaterialisationOutcome, { kind: "failed" }>>;

type PersistedRun = RunDescriptor & Readonly<{ runId: RunId }>;

/** What a scope is for, published when it is planned and so known even if it never runs. */
export type PersistedRunIdentity = Readonly<{
  contract: typeof RUN_CONTRACT;
  version: 2;
  suiteExecution: SuiteExecutionId;
  scope: ExecutionScopeId;
  phase: ExecutionPhase;
  run: PersistedRun;
}>;

type PersistedSession<Outcome> =
  | Readonly<{ kind: "completed"; outcome: Outcome }>
  | Readonly<{ kind: "failed"; error: SerializedError }>
  | Readonly<{ kind: "not-started"; error: SerializedError }>;

type OutcomeEnvelope<Contract extends string, Outcome> = Readonly<{
  contract: Contract;
  version: 3;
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
>;

export type PersistedReplayOutcome = OutcomeEnvelope<
  typeof REPLAY_OUTCOME_CONTRACT,
  SerializedReplayOutcome
> &
  Readonly<{
    /** @minLength 1 */
    materialisationPath?: string;
  }>;

type PersistedPreparation = Readonly<{
  /** @minLength 1 */
  id: string;
  /** @minLength 1 */
  use: string;
}>;

/** Which preparation a scope is for, published when it is planned. */
export type PersistedPreparationIdentity = Readonly<{
  contract: typeof PREPARATION_CONTRACT;
  version: 1;
  suiteExecution: SuiteExecutionId;
  scope: ExecutionScopeId;
  preparation: PersistedPreparation;
}>;

/** How the lifetime of one preparation went. Contains neither its values nor how its dependents fared. */
export type PersistedPreparationOutcome = Readonly<{
  contract: typeof PREPARATION_OUTCOME_CONTRACT;
  version: 1;
  suiteExecution: SuiteExecutionId;
  scope: ExecutionScopeId;
  preparation: PersistedPreparation;
  outcome:
    | Readonly<{
        kind: "not-provided" | "unexpected";
        error: SerializedError;
      }>
    | Readonly<{
        kind: "provided";
        releaseErrors: readonly SerializedError[];
      }>;
}>;

export type PersistedOutcome =
  | PersistedLiveExecutionOutcome
  | PersistedMaterialiseOutcome
  | PersistedReplayOutcome
  | PersistedPreparationOutcome;

export const runContract = defineJsonContract<PersistedRunIdentity>(
  RUN_CONTRACT,
  runSchema,
);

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

export const preparationContract =
  defineJsonContract<PersistedPreparationIdentity>(
    PREPARATION_CONTRACT,
    preparationSchema,
  );

export const preparationOutcomeContract =
  defineJsonContract<PersistedPreparationOutcome>(
    PREPARATION_OUTCOME_CONTRACT,
    preparationOutcomeSchema,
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
    case PREPARATION_OUTCOME_CONTRACT:
      return preparationOutcomeContract.decode(raw);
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

type RunMeta = RunDescriptor & Pick<Run, "id">;

function toPersistedRun(run: RunMeta): PersistedRun {
  return {
    runId: run.id,
    test: run.test,
    journey: run.journey,
    ...(run.touchpoint !== undefined && { touchpoint: run.touchpoint }),
    ...(run.caseId !== undefined && { caseId: run.caseId }),
    executor: run.executor,
    inputMode: run.inputMode,
    checks: [...run.checks],
  };
}

export const toRunIdentity = (
  scope: ExecutionScope,
  run: RunMeta,
): PersistedRunIdentity => ({
  contract: RUN_CONTRACT,
  version: 2,
  suiteExecution: scope.suiteExecution,
  scope: scope.id,
  phase: scope.phase,
  run: toPersistedRun(run),
});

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
    version: 3,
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
  attempt: SessionAttempt<MaterialiseResult>,
): PersistedMaterialiseOutcome {
  return toEnvelope(
    MATERIALISE_OUTCOME_CONTRACT,
    scope,
    run,
    attempt,
    (result) =>
      result.kind === "completed"
        ? {
            kind: "completed" as const,
            steps: result.steps,
            write:
              result.write.kind === "written"
                ? { kind: "written" as const, path: result.write.path }
                : {
                    kind: "failed" as const,
                    error: serializeError(result.write.error),
                  },
          }
        : serializeFailed(result),
  );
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

export const toPreparationIdentity = (
  scope: EvidenceScope,
  { id, use }: ConfiguredPreparation,
): PersistedPreparationIdentity => ({
  contract: PREPARATION_CONTRACT,
  version: 1,
  suiteExecution: scope.suiteExecution,
  scope: scope.id,
  preparation: { id, use },
});

export const toPreparationOutcome = (
  scope: EvidenceScope,
  { id, use }: ConfiguredPreparation,
  outcome: PreparationEnd<unknown>,
): PersistedPreparationOutcome => ({
  contract: PREPARATION_OUTCOME_CONTRACT,
  version: 1,
  suiteExecution: scope.suiteExecution,
  scope: scope.id,
  preparation: { id, use },
  outcome:
    outcome.kind === "provided"
      ? {
          kind: "provided",
          releaseErrors: outcome.releaseErrors.map(serializeError),
        }
      : { kind: outcome.kind, error: serializeError(outcome.error) },
});

/** Decodes a published Mesh outcome and checks that it belongs to `scope`. */
export function readPersistedOutcome(
  scope: Pick<ScopeRecord, "id" | "suiteExecution">,
  product: ArtifactRef,
): PersistedOutcome {
  const outcome = decodePersistedOutcome(readJson(product.path));
  if (outcome.contract !== product.contract)
    throw new Error(
      `Outcome contract mismatch for ${product.path}: metadata declares ${product.contract}, file contains ${outcome.contract}`,
    );
  if (outcome.scope !== scope.id)
    throw new Error(
      `Outcome scope mismatch for ${product.path}: it lies in ${scope.id}, file contains ${outcome.scope}`,
    );
  if (outcome.suiteExecution !== scope.suiteExecution)
    throw new Error(
      `Outcome execution mismatch for ${product.path}: it lies in ${scope.suiteExecution}, file contains ${outcome.suiteExecution}`,
    );
  return outcome;
}
