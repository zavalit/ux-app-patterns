// Self-contained, serializable execution report model owned by host so CLI is only one consumer.
import type {
  ArtifactRef,
  CheckResult,
  ExecutionOutcome,
  FailedStep,
  Id,
  MaterialisationOutcome,
  MaterialiseOutcome,
  SessionResult,
  TakenStep,
} from "@ux-app-patterns/execution-model";

export type RunDescriptor = Readonly<{
  test: string;
  journey: string;
  caseId?: string;
  executor: string;
  inputMode: Id;
  /** The ids of the checks this journey declares; each of them has to run. */
  checks: readonly string[];
}>;

export type RunStatus = "passed" | "failed";

export type ReplayReport = Readonly<{
  status: RunStatus;
  materialisationPath?: string;
  steps: readonly TakenStep[];
  failedStep?: FailedStep;
  unverified?: readonly Id[];
  assumed?: readonly Id[];
  findings: readonly string[];
  artifacts: readonly ArtifactRef[];
  lifecycleErrors?: readonly string[];
  error?: string;
}>;

/** Self-contained outcome of one run. Independently reconstructible without terminal output. */
export type RunReport = Readonly<{
  test: string;
  journey: string;
  caseId?: string;
  executor: string;
  inputMode: Id;
  status: RunStatus;
  declaredChecks: readonly string[];
  findings: readonly string[];
  steps: readonly TakenStep[];
  failedStep?: FailedStep;
  materialisationPath?: string;
  artifacts: readonly ArtifactRef[];
  lifecycleErrors?: readonly string[];
  replayed?: ReplayReport;
  error?: string;
}>;

/** Only what live and replayed steps have in common, so both are reported alike. */
export const takenOf = ({
  relationship,
  performed,
  canonicalFailure,
  checks,
}: TakenStep): TakenStep => ({
  relationship,
  performed,
  ...(canonicalFailure && { canonicalFailure }),
  ...(checks?.length && { checks }),
});

const checksOf = (steps: readonly TakenStep[]): readonly CheckResult[] =>
  steps.flatMap(({ checks = [] }) => checks);

const failedChecksOf = (results: readonly CheckResult[]): readonly string[] =>
  results
    .filter(({ status }) => status === "failed")
    .map(
      ({ checkId, message }) =>
        `${checkId} failed${message ? `: ${message}` : ""}`,
    );

/** The findings among `results`, and the declared checks of `run` that have no result; empty when all of them passed. */
export function findingsOf(
  run: Pick<RunDescriptor, "checks">,
  results: readonly CheckResult[],
): readonly string[] {
  // Later results of one check are numbered: `id`, `id#2`, ...
  const missing = run.checks
    .filter(
      (id) =>
        !results.some(
          ({ checkId }) => checkId === id || checkId.startsWith(`${id}#`),
        ),
    )
    .map((id) => `${id} never ran`);
  return [...missing, ...failedChecksOf(results)];
}

function runMeta(run: RunDescriptor) {
  const { test, journey, caseId, executor, inputMode } = run;
  return {
    test,
    journey,
    executor,
    inputMode,
    ...(caseId !== undefined && { caseId }),
  };
}

export function emptyRunReport(run: RunDescriptor): RunReport {
  return {
    ...runMeta(run),
    status: "passed",
    declaredChecks: [...run.checks],
    findings: [],
    steps: [],
    artifacts: [],
  };
}

function artifactMeta(session: SessionResult<unknown>) {
  return {
    artifacts: session.artifacts,
    ...(session.lifecycleErrors?.length
      ? { lifecycleErrors: session.lifecycleErrors }
      : {}),
  };
}

export function summarizeExecution(
  run: RunDescriptor,
  session: SessionResult<ExecutionOutcome>,
): RunReport {
  if (session.kind === "failed") {
    return {
      ...emptyRunReport(run),
      status: "failed",
      ...artifactMeta(session),
      error: session.error.message,
    };
  }
  const outcome = session.result;
  const steps = outcome.steps.map(takenOf);
  const results = checksOf(steps);
  const findings =
    outcome.kind === "completed"
      ? findingsOf(run, results)
      : failedChecksOf(results);
  const status: RunStatus =
    outcome.kind === "completed" && !findings.length ? "passed" : "failed";
  return {
    ...runMeta(run),
    status,
    declaredChecks: [...run.checks],
    findings,
    steps,
    ...(outcome.kind === "failed" &&
      outcome.failedStep && { failedStep: outcome.failedStep }),
    ...artifactMeta(session),
    ...(outcome.kind === "failed" && { error: outcome.error.message }),
  };
}

export function summarizeMaterialisation(
  run: RunDescriptor,
  session: SessionResult<MaterialiseOutcome>,
  materialisationPath?: string,
): RunReport {
  if (session.kind === "failed") {
    return {
      ...emptyRunReport(run),
      status: "failed",
      ...artifactMeta(session),
      error: session.error.message,
    };
  }
  const outcome = session.result;
  const steps = outcome.steps.map(takenOf);
  const status: RunStatus = outcome.kind === "completed" ? "passed" : "failed";
  return {
    ...runMeta(run),
    status,
    declaredChecks: [...run.checks],
    findings: [],
    steps,
    ...(outcome.kind === "failed" &&
      outcome.failedStep && { failedStep: outcome.failedStep }),
    ...(outcome.kind === "completed" &&
      materialisationPath !== undefined && { materialisationPath }),
    ...artifactMeta(session),
    ...(outcome.kind === "failed" && { error: outcome.error.message }),
  };
}

export function summarizeReplay(
  run: Pick<RunDescriptor, "checks">,
  session: SessionResult<MaterialisationOutcome>,
  materialisationPath?: string,
): ReplayReport {
  if (session.kind === "failed") {
    return {
      status: "failed",
      ...(materialisationPath !== undefined && { materialisationPath }),
      steps: [],
      findings: [],
      ...artifactMeta(session),
      error: session.error.message,
    };
  }
  const outcome = session.result;
  const steps = outcome.steps.map(takenOf);
  const results = checksOf(steps);
  const findings =
    outcome.kind === "completed"
      ? findingsOf(run, results)
      : failedChecksOf(results);
  const status: RunStatus =
    outcome.kind === "completed" && !findings.length ? "passed" : "failed";
  return {
    status,
    ...(materialisationPath !== undefined && { materialisationPath }),
    steps,
    ...(outcome.kind === "failed" &&
      outcome.failedStep && { failedStep: outcome.failedStep }),
    ...(outcome.kind === "completed" && {
      unverified: outcome.result.unverified,
      assumed: outcome.result.assumed,
    }),
    findings,
    ...artifactMeta(session),
    ...(outcome.kind === "failed" && { error: outcome.error.message }),
  };
}

export function withReplay(base: RunReport, replayed: ReplayReport): RunReport {
  return {
    ...base,
    status:
      base.status === "passed" && replayed.status === "passed"
        ? "passed"
        : "failed",
    replayed,
  };
}

export function failedRunReport(
  run: RunDescriptor,
  error: unknown,
  prior?: RunReport,
): RunReport {
  const message = error instanceof Error ? error.message : String(error);
  return {
    ...(prior ?? emptyRunReport(run)),
    status: "failed",
    error: message,
  };
}
