// Live execution outcome contract derived directly from execution-model's ExecutionOutcome.
import { Ajv } from "ajv";
import type {
  ExecutionOutcome,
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
import { readEvidenceJson } from "./persistence.ts";
import liveExecutionOutcomeSchema from "./schemas/execution-outcome.schema.json" with { type: "json" };

export const LIVE_EXECUTION_OUTCOME_CONTRACT =
  "mesh/execution-outcome/v1" as const;

export type LiveExecutionAttempt =
  | Readonly<{ kind: "session"; session: SessionResult<ExecutionOutcome> }>
  | Readonly<{ kind: "rejected"; error: Error }>;

export type SerializedExecutionOutcome =
  | Extract<ExecutionOutcome, { kind: "completed" }>
  | (Omit<Extract<ExecutionOutcome, { kind: "failed" }>, "error"> &
      Readonly<{ error: SerializedError }>);

export type PersistedLiveExecutionOutcome = Readonly<{
  contract: typeof LIVE_EXECUTION_OUTCOME_CONTRACT;
  version: 1;
  suiteExecution: SuiteExecutionId;
  scope: ExecutionScopeId;
  run: RunDescriptor & Readonly<{ runId: RunId }>;
  session:
    | Readonly<{ kind: "completed"; outcome: SerializedExecutionOutcome }>
    | Readonly<{ kind: "failed"; error: SerializedError }>
    | Readonly<{ kind: "not-started"; error: SerializedError }>;
  lifecycleErrors?: readonly string[];
}>;

const ajv = new Ajv({ allErrors: true });
const validateLiveOutcome = ajv.compile<PersistedLiveExecutionOutcome>(
  liveExecutionOutcomeSchema,
);

function serializeError(error: Error): SerializedError {
  return { name: error.name || "Error", message: error.message };
}

export function toLiveExecutionOutcome(
  scope: ExecutionScope,
  run: Pick<
    Run,
    "id" | "test" | "journey" | "caseId" | "executor" | "inputMode" | "checks"
  >,
  attempt: LiveExecutionAttempt,
): PersistedLiveExecutionOutcome {
  const runMeta: PersistedLiveExecutionOutcome["run"] = {
    runId: run.id,
    test: run.test,
    journey: run.journey,
    ...(run.caseId !== undefined && { caseId: run.caseId }),
    executor: run.executor,
    inputMode: run.inputMode,
    checks: [...run.checks],
  };

  if (attempt.kind === "rejected") {
    return {
      contract: LIVE_EXECUTION_OUTCOME_CONTRACT,
      version: 1,
      suiteExecution: scope.suiteExecution,
      scope: scope.id,
      run: runMeta,
      session: {
        kind: "not-started",
        error: serializeError(attempt.error),
      },
    };
  }

  const { session } = attempt;
  const sessionState: PersistedLiveExecutionOutcome["session"] =
    session.kind === "failed"
      ? { kind: "failed", error: serializeError(session.error) }
      : {
          kind: "completed",
          outcome:
            session.result.kind === "completed"
              ? session.result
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
    contract: LIVE_EXECUTION_OUTCOME_CONTRACT,
    version: 1,
    suiteExecution: scope.suiteExecution,
    scope: scope.id,
    run: runMeta,
    session: sessionState,
    ...(session.lifecycleErrors?.length && {
      lifecycleErrors: [...session.lifecycleErrors],
    }),
  };
}

export function decodeLiveExecutionOutcome(
  raw: unknown,
): PersistedLiveExecutionOutcome {
  if (!validateLiveOutcome(raw))
    throw new Error(
      `Invalid ${LIVE_EXECUTION_OUTCOME_CONTRACT}: ${ajv.errorsText(validateLiveOutcome.errors)}`,
    );
  return raw;
}

export function readLiveExecutionOutcome(
  rootDir: string,
  entry: EvidenceReference,
): PersistedLiveExecutionOutcome {
  const outcome = decodeLiveExecutionOutcome(readEvidenceJson(rootDir, entry));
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
