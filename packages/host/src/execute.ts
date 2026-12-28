// Host suite execution coordinator threading immutable EvidenceCollection values
// across live, materialise, and replay phases.
import { existsSync, readFileSync } from "node:fs";
import {
  assertNever,
  type ArtifactRef,
  type CheckResult,
  type DataProducer,
  type ExecutionOutcome,
  type Materialisation,
  type MaterialisationOutcome,
  type MaterialiseOutcome,
  type SessionResult,
} from "@ux-app-patterns/execution-model";
import {
  createManifest,
  emptyCollection,
  finalizeCollection,
  hostProducer,
  liveOutcomeContract,
  materialiseOutcomeContract,
  recordScopeArtifacts,
  replayOutcomeContract,
  toLiveOutcome,
  toMaterialiseOutcome,
  toReplayOutcome,
  transitionScope,
  writeAtomicJson,
  writeEvidenceJson,
  writeManifest,
  type EvidenceCollection,
  type JsonContract,
  type ScopeAggregationResult,
  type ScopeAvailability,
} from "./evidence/index.ts";
import type {
  ExecutionScope,
  ExecutionScopeId,
  LoadedSuite,
  Run,
  RunDescriptor,
} from "./suite.ts";

export type EvidenceSuiteTarget = Pick<
  LoadedSuite,
  "executionId" | "rootDir" | "manifestPath"
>;

export type ExecutionMode =
  | Readonly<{ kind: "live" }>
  | Readonly<{
      kind: "materialise" | "replay" | "materialise-and-replay";
      materialisationPathOf: (run: Run) => string;
    }>;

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
export type MaterialiseResult =
  | (Extract<MaterialiseOutcome, { kind: "completed" }> &
      Readonly<{ write: MaterialisationWrite }>)
  | Extract<MaterialiseOutcome, { kind: "failed" }>;

export type LiveRunResult = Readonly<{
  kind: "live";
  run: Run;
  scope: ExecutionScope;
  attempt: SessionAttempt<ExecutionOutcome>;
  evidenceErrors: readonly string[];
}>;

export type MaterialiseRunResult = Readonly<{
  kind: "materialise";
  run: Run;
  scope: ExecutionScope;
  attempt: SessionAttempt<MaterialiseResult>;
  evidenceErrors: readonly string[];
}>;

export type ReplayRunResult = Readonly<{
  kind: "replay";
  run: Run;
  scope: ExecutionScope;
  materialisationPath: string;
  attempt: SessionAttempt<MaterialisationOutcome>;
  evidenceErrors: readonly string[];
}>;

export type SkippedReplayResult = Readonly<{
  kind: "skipped";
  scope: ExecutionScope;
  evidenceErrors: readonly string[];
}>;

export type MaterialiseAndReplayRunResult = Readonly<{
  kind: "materialise-and-replay";
  run: Run;
  materialise: MaterialiseRunResult;
  replay: ReplayRunResult | SkippedReplayResult;
}>;

export type SuiteRunResult =
  | LiveRunResult
  | MaterialiseRunResult
  | ReplayRunResult
  | MaterialiseAndReplayRunResult;

type SuitePaths = Pick<LoadedSuite, "rootDir" | "manifestPath">;

type PlannedRun =
  | Readonly<{ kind: "live"; run: Run; scope: ExecutionScope }>
  | Readonly<{
      kind: "materialise";
      run: Run;
      scope: ExecutionScope;
      materialisationPath: string;
    }>
  | Readonly<{
      kind: "replay";
      run: Run;
      scope: ExecutionScope;
      materialisationPath: string;
    }>
  | Readonly<{
      kind: "materialise-and-replay";
      run: Run;
      materialiseScope: ExecutionScope;
      replayScope: ExecutionScope;
      materialisationPath: string;
    }>;

type StructuredEvidence<D> = Readonly<{
  fileName: string;
  data: D;
  contract: JsonContract<D>;
  producer?: DataProducer;
}>;

const errorMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

const sessionArtifactsOf = (
  attempt: SessionAttempt<unknown>,
): readonly ArtifactRef[] =>
  attempt.kind === "session" ? attempt.session.artifacts : [];

async function captureSession<T>(
  work: () => Promise<SessionResult<T>>,
): Promise<SessionAttempt<T>> {
  try {
    return { kind: "session", session: await work() };
  } catch (cause) {
    return { kind: "rejected", error: asError(cause) };
  }
}

function writeMaterialisation(
  filePath: string,
  materialisation: Materialisation,
): MaterialisationWrite {
  try {
    writeAtomicJson(filePath, materialisation);
    return { kind: "written", path: filePath };
  } catch (cause) {
    return { kind: "failed", error: asError(cause) };
  }
}

function readMaterialisation(filePath: string): Materialisation {
  if (!existsSync(filePath))
    throw new Error(
      `Materialisation artifact not found: ${filePath}. Run with --materialise first (or --materialise --replay).`,
    );
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new Error(
      `Materialisation artifact at ${filePath} must be a JSON object`,
    );
  return parsed as Materialisation;
}

/** Effectful upfront scope allocation performed once at the host boundary before execution. */
function allocatePlan(
  runs: readonly Run[],
  mode: ExecutionMode,
): readonly PlannedRun[] {
  return runs.map((run) => {
    switch (mode.kind) {
      case "live":
        return { kind: "live", run, scope: run.allocateScope("execute") };
      case "materialise":
        return {
          kind: "materialise",
          run,
          scope: run.allocateScope("materialise"),
          materialisationPath: mode.materialisationPathOf(run),
        };
      case "replay":
        return {
          kind: "replay",
          run,
          scope: run.allocateScope("replay"),
          materialisationPath: mode.materialisationPathOf(run),
        };
      case "materialise-and-replay":
        return {
          kind: "materialise-and-replay",
          run,
          materialiseScope: run.allocateScope("materialise"),
          replayScope: run.allocateScope("replay"),
          materialisationPath: mode.materialisationPathOf(run),
        };
      default:
        return assertNever(mode, "Unexpected execution mode");
    }
  });
}

function plannedScopeIds(
  plan: readonly PlannedRun[],
): readonly ExecutionScopeId[] {
  return plan.flatMap((item) =>
    item.kind === "materialise-and-replay"
      ? [item.materialiseScope.id, item.replayScope.id]
      : [item.scope.id],
  );
}

function markScope(
  collection: EvidenceCollection,
  manifestPath: string,
  scopeId: ExecutionScopeId,
  availability: ScopeAvailability,
): ScopeAggregationResult {
  const next = transitionScope(collection, scopeId, availability);
  try {
    writeManifest(manifestPath, next);
    return { collection: next, errors: [] };
  } catch (cause) {
    return {
      collection: next,
      errors: [`manifest write (${scopeId}): ${errorMessage(cause)}`],
    };
  }
}

/**
 * Generic scoped evidence lifecycle helper: marks a scope in-progress, runs the work,
 * validates and writes its structured evidence product (capturing validation or I/O errors),
 * and registers all surviving native artifacts into manifest.json.
 */
async function runScopedPhase<O, D>(
  collection: EvidenceCollection,
  suite: SuitePaths,
  scope: ExecutionScope,
  work: () => Promise<O>,
  artifactsOf: (output: O) => readonly ArtifactRef[],
  structuredOf: (output: O) => StructuredEvidence<D>,
): Promise<
  Readonly<{
    collection: EvidenceCollection;
    output: O;
    evidenceErrors: readonly string[];
  }>
> {
  const started = markScope(
    collection,
    suite.manifestPath,
    scope.id,
    "in-progress",
  );
  const output = await work();
  const errors = [...started.errors];
  const artifacts: ArtifactRef[] = [];
  try {
    const product = structuredOf(output);
    artifacts.push(
      writeEvidenceJson(
        suite.rootDir,
        scope.directory.path,
        product.fileName,
        product.data,
        product.contract,
        product.producer,
      ),
    );
  } catch (cause) {
    errors.push(`evidence persistence (${scope.id}): ${errorMessage(cause)}`);
  }
  artifacts.push(...artifactsOf(output));
  const recorded = recordScopeArtifacts(
    started.collection,
    suite.rootDir,
    suite.manifestPath,
    scope.id,
    scope.directory.path,
    artifacts,
    errors,
  );
  return {
    collection: recorded.collection,
    output,
    evidenceErrors: recorded.errors,
  };
}

async function attemptMaterialise(
  run: Run,
  scope: ExecutionScope,
  materialisationPath: string,
): Promise<SessionAttempt<MaterialiseResult>> {
  const attempt = await captureSession(() =>
    run.materialise({ artifacts: scope.directory }),
  );
  if (attempt.kind === "rejected") return attempt;
  const { session } = attempt;
  if (session.kind === "failed") return { kind: "session", session };
  const { result } = session;
  if (result.kind === "failed")
    return { kind: "session", session: { ...session, result } };
  return {
    kind: "session",
    session: {
      ...session,
      result: {
        ...result,
        write: writeMaterialisation(
          materialisationPath,
          result.materialisation,
        ),
      },
    },
  };
}

const writtenMaterialisationPath = (
  attempt: SessionAttempt<MaterialiseResult>,
): string | undefined =>
  attempt.kind === "session" &&
  attempt.session.kind === "completed" &&
  attempt.session.result.kind === "completed" &&
  attempt.session.result.write.kind === "written"
    ? attempt.session.result.write.path
    : undefined;

async function runLivePhase(
  collection: EvidenceCollection,
  suite: SuitePaths,
  run: Run,
  scope: ExecutionScope,
): Promise<
  Readonly<{ collection: EvidenceCollection; result: LiveRunResult }>
> {
  const phase = await runScopedPhase(
    collection,
    suite,
    scope,
    () => captureSession(() => run.execute({ artifacts: scope.directory })),
    sessionArtifactsOf,
    (attempt) => ({
      fileName: "outcome.json",
      data: toLiveOutcome(scope, run, attempt),
      contract: liveOutcomeContract,
      producer: hostProducer,
    }),
  );
  return {
    collection: phase.collection,
    result: {
      kind: "live",
      run,
      scope,
      attempt: phase.output,
      evidenceErrors: phase.evidenceErrors,
    },
  };
}

async function runMaterialisePhase(
  collection: EvidenceCollection,
  suite: SuitePaths,
  run: Run,
  scope: ExecutionScope,
  materialisationPath: string,
): Promise<
  Readonly<{ collection: EvidenceCollection; result: MaterialiseRunResult }>
> {
  const phase = await runScopedPhase(
    collection,
    suite,
    scope,
    () => attemptMaterialise(run, scope, materialisationPath),
    sessionArtifactsOf,
    (attempt) => ({
      fileName: "outcome.json",
      data: toMaterialiseOutcome(scope, run, attempt),
      contract: materialiseOutcomeContract,
      producer: hostProducer,
    }),
  );
  return {
    collection: phase.collection,
    result: {
      kind: "materialise",
      run,
      scope,
      attempt: phase.output,
      evidenceErrors: phase.evidenceErrors,
    },
  };
}

async function runReplayPhase(
  collection: EvidenceCollection,
  suite: SuitePaths,
  run: Run,
  scope: ExecutionScope,
  materialisationPath: string,
): Promise<
  Readonly<{ collection: EvidenceCollection; result: ReplayRunResult }>
> {
  const phase = await runScopedPhase(
    collection,
    suite,
    scope,
    () =>
      captureSession(async () =>
        run.verify(readMaterialisation(materialisationPath), {
          artifacts: scope.directory,
        }),
      ),
    sessionArtifactsOf,
    (attempt) => ({
      fileName: "outcome.json",
      data: toReplayOutcome(scope, run, attempt, materialisationPath),
      contract: replayOutcomeContract,
      producer: hostProducer,
    }),
  );
  return {
    collection: phase.collection,
    result: {
      kind: "replay",
      run,
      scope,
      materialisationPath,
      attempt: phase.output,
      evidenceErrors: phase.evidenceErrors,
    },
  };
}

const evidenceErrorsOf = (result: SuiteRunResult): readonly string[] =>
  result.kind === "materialise-and-replay"
    ? [...result.materialise.evidenceErrors, ...result.replay.evidenceErrors]
    : result.evidenceErrors;

async function runPlanned(
  collection: EvidenceCollection,
  suite: SuitePaths,
  planned: PlannedRun,
): Promise<
  Readonly<{ collection: EvidenceCollection; result: SuiteRunResult }>
> {
  switch (planned.kind) {
    case "live":
      return runLivePhase(collection, suite, planned.run, planned.scope);
    case "materialise":
      return runMaterialisePhase(
        collection,
        suite,
        planned.run,
        planned.scope,
        planned.materialisationPath,
      );
    case "replay":
      return runReplayPhase(
        collection,
        suite,
        planned.run,
        planned.scope,
        planned.materialisationPath,
      );
    case "materialise-and-replay": {
      const mat = await runMaterialisePhase(
        collection,
        suite,
        planned.run,
        planned.materialiseScope,
        planned.materialisationPath,
      );
      const writtenPath = writtenMaterialisationPath(mat.result.attempt);
      if (writtenPath !== undefined) {
        const rep = await runReplayPhase(
          mat.collection,
          suite,
          planned.run,
          planned.replayScope,
          writtenPath,
        );
        return {
          collection: rep.collection,
          result: {
            kind: "materialise-and-replay",
            run: planned.run,
            materialise: mat.result,
            replay: rep.result,
          },
        };
      }
      const skipped = markScope(
        mat.collection,
        suite.manifestPath,
        planned.replayScope.id,
        "skipped",
      );
      return {
        collection: skipped.collection,
        result: {
          kind: "materialise-and-replay",
          run: planned.run,
          materialise: mat.result,
          replay: {
            kind: "skipped",
            scope: planned.replayScope,
            evidenceErrors: skipped.errors,
          },
        },
      };
    }
    default:
      return assertNever(planned, "Unexpected planned run");
  }
}

/**
 * Verifies every declared check ran and reports missing or failed checks.
 * Empty when every declared check ran and passed.
 */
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
  const failed = results
    .filter(({ status }) => status === "failed")
    .map(
      ({ checkId, message }) =>
        `${checkId} failed${message ? `: ${message}` : ""}`,
    );
  return [...missing, ...failed];
}

/**
 * Executes planned runs in the given mode, threading immutable EvidenceCollection values
 * and persisting manifest.json atomically. Refuses to overwrite an existing manifest
 * and rejects if any mandatory evidence persistence failure occurred.
 */
export async function* executeSuite(
  suite: EvidenceSuiteTarget,
  runs: readonly Run[],
  mode: ExecutionMode = { kind: "live" },
): AsyncGenerator<SuiteRunResult, EvidenceCollection, void> {
  const plan = allocatePlan(runs, mode);
  let collection = emptyCollection(suite.executionId, plannedScopeIds(plan));
  createManifest(suite.manifestPath, collection);
  const persistenceErrors: string[] = [];

  try {
    for (const planned of plan) {
      const step = await runPlanned(collection, suite, planned);
      collection = step.collection;
      persistenceErrors.push(...evidenceErrorsOf(step.result));
      yield step.result;
    }
  } finally {
    collection = finalizeCollection(collection);
    try {
      writeManifest(suite.manifestPath, collection);
    } catch (cause) {
      persistenceErrors.push(`manifest finalize: ${errorMessage(cause)}`);
    }
  }

  if (persistenceErrors.length)
    throw new Error(
      `Evidence persistence failed:\n${persistenceErrors.map((e) => `  ${e}`).join("\n")}`,
    );
  return collection;
}
