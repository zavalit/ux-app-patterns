// Composable live-execution vertical slice:
// execute -> obtain domain outcome + ArtifactRef[] -> persist outcome.json ->
// aggregate generic ArtifactRef[] into immutable EvidenceCollection -> persist manifest.json.
import type { ArtifactRef } from "@ux-app-patterns/execution-model";
import {
  emptyCollection,
  finalizeCollection,
  hostProducer,
  LIVE_EXECUTION_OUTCOME_CONTRACT,
  recordScopeArtifacts,
  toLiveExecutionOutcome,
  transitionScope,
  writeEvidenceJson,
  writeManifest,
  type EvidenceCollection,
  type LiveExecutionAttempt,
} from "./evidence/index.ts";
import type { ExecutionScope, LoadedSuite, Run } from "./suite.ts";

export type LiveRunExecution = Readonly<{
  run: Run;
  scope: ExecutionScope;
  attempt: LiveExecutionAttempt;
  evidenceErrors: readonly string[];
}>;

const errorMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

async function executeLiveStep(
  collection: EvidenceCollection,
  suite: Pick<LoadedSuite, "rootDir" | "manifestPath">,
  run: Run,
  scope: ExecutionScope,
): Promise<
  Readonly<{ collection: EvidenceCollection; execution: LiveRunExecution }>
> {
  const stepErrors: string[] = [];
  const next = transitionScope(collection, scope.id, "in-progress");
  try {
    writeManifest(suite.manifestPath, next);
  } catch (cause) {
    stepErrors.push(`manifest write (${scope.id}): ${errorMessage(cause)}`);
  }

  let attempt: LiveExecutionAttempt;
  try {
    attempt = {
      kind: "session",
      session: await run.execute({ artifacts: scope.directory }),
    };
  } catch (cause) {
    attempt = { kind: "rejected", error: asError(cause) };
  }

  const artifacts: ArtifactRef[] = [];
  try {
    artifacts.push(
      writeEvidenceJson(
        suite.rootDir,
        scope.directory.path,
        "outcome.json",
        toLiveExecutionOutcome(scope, run, attempt),
        LIVE_EXECUTION_OUTCOME_CONTRACT,
        hostProducer,
      ),
    );
  } catch (cause) {
    stepErrors.push(
      `outcome persistence (${scope.id}): ${errorMessage(cause)}`,
    );
  }
  if (attempt.kind === "session") artifacts.push(...attempt.session.artifacts);

  const recorded = recordScopeArtifacts(
    next,
    suite.rootDir,
    suite.manifestPath,
    scope.id,
    scope.directory.path,
    artifacts,
    stepErrors,
  );
  return {
    collection: recorded.collection,
    execution: {
      run,
      scope,
      attempt,
      evidenceErrors: recorded.errors,
    },
  };
}

/**
 * Executes the given live runs as one planned suite execution, threading an immutable
 * EvidenceCollection across each run and persisting manifest.json incrementally.
 * Mandatory persistence failures preserve partial evidence and reject completion.
 */
export async function* executeLiveRuns(
  suite: Pick<LoadedSuite, "executionId" | "rootDir" | "manifestPath">,
  runs: readonly Run[],
): AsyncGenerator<LiveRunExecution, EvidenceCollection, void> {
  const plan = runs.map((run) => ({
    run,
    scope: run.allocateScope("execute"),
  }));
  let collection = emptyCollection(
    suite.executionId,
    plan.map(({ scope }) => scope.id),
  );
  const persistenceErrors: string[] = [];
  try {
    writeManifest(suite.manifestPath, collection);
  } catch (cause) {
    persistenceErrors.push(`manifest write: ${errorMessage(cause)}`);
  }

  let finalized = false;
  const finalize = () => {
    if (finalized) return;
    finalized = true;
    collection = finalizeCollection(collection);
    try {
      writeManifest(suite.manifestPath, collection);
    } catch (cause) {
      persistenceErrors.push(`manifest finalize: ${errorMessage(cause)}`);
    }
  };

  try {
    for (const { run, scope } of plan) {
      const step = await executeLiveStep(collection, suite, run, scope);
      collection = step.collection;
      persistenceErrors.push(...step.execution.evidenceErrors);
      yield step.execution;
    }
  } finally {
    finalize();
  }

  if (persistenceErrors.length)
    throw new Error(
      `Evidence persistence failed:\n${persistenceErrors.map((e) => `  ${e}`).join("\n")}`,
    );
  return collection;
}
