// Independent journey operations, each contributing the evidence of the one scope it is given.
// Callers compose them by passing the result of one operation into the next.
import { existsSync, readFileSync } from "node:fs";
import type {
  CheckResult,
  EffectResult,
  Materialisation,
  MaterialiseOutcome,
  SessionResult,
} from "@ux-app-patterns/execution-model";
import { asError } from "./errors.ts";
import {
  liveOutcomeContract,
  materialiseOutcomeContract,
  planScope,
  publishJson,
  replayOutcomeContract,
  runContract,
  toLiveOutcome,
  toMaterialiseOutcome,
  toReplayOutcome,
  toRunIdentity,
  withEvidence,
  writeAtomicJson,
} from "./evidence/index.ts";
import type {
  ExecutionPhase,
  ExecutionScope,
  Run,
  RunDescriptor,
} from "./suite.ts";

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

/** The reusable document a materialisation produced, if it was written. */
export const writtenMaterialisationPath = (
  attempt: SessionAttempt<MaterialiseResult>,
): string | undefined =>
  attempt.kind === "session" &&
  attempt.session.kind === "completed" &&
  attempt.session.result.kind === "completed" &&
  attempt.session.result.write.kind === "written"
    ? attempt.session.result.write.path
    : undefined;

/** Allocates and plans the scope of one phase, and publishes what it is for. */
export function planRun(run: Run, phase: ExecutionPhase): ExecutionScope {
  const scope = planScope(run.allocateScope(phase));
  publishJson(scope, {
    fileName: "run.json",
    data: toRunIdentity(scope, run),
    contract: runContract,
  });
  return scope;
}

/** Executes the journey live. */
export const executeRun = (run: Run, scope: ExecutionScope) =>
  withEvidence(
    scope,
    () => captureSession(() => run.execute({ artifacts: scope.directory })),
    (attempt) => ({
      fileName: "outcome.json",
      data: toLiveOutcome(scope, run, attempt),
      contract: liveOutcomeContract,
    }),
  );

/** Materialises the journey and writes the reusable document to `materialisationPath`. */
export const materialiseRun = (
  run: Run,
  scope: ExecutionScope,
  materialisationPath: string,
) =>
  withEvidence(
    scope,
    () => attemptMaterialise(run, scope, materialisationPath),
    (attempt) => ({
      fileName: "outcome.json",
      data: toMaterialiseOutcome(scope, run, attempt),
      contract: materialiseOutcomeContract,
    }),
  );

/** Replays the document saved at `materialisationPath`. */
export const replayRun = (
  run: Run,
  scope: ExecutionScope,
  materialisationPath: string,
) =>
  withEvidence(
    scope,
    () =>
      captureSession(async () =>
        run.verify(readMaterialisation(materialisationPath), {
          artifacts: scope.directory,
        }),
      ),
    (attempt) => ({
      fileName: "outcome.json",
      data: toReplayOutcome(scope, run, attempt, materialisationPath),
      contract: replayOutcomeContract,
    }),
  );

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

/** What verifiers did not find as an Effect says. The journey was experienced nevertheless. */
export const effectFindingsOf = (
  effects: readonly EffectResult[],
): readonly string[] =>
  effects.flatMap(({ id, artifacts }) =>
    artifacts.flatMap(({ relation, artifact, verification }) =>
      verification.kind === "failed"
        ? [
            `${id}: ${artifact} was not ${relation} as modeled: ${verification.message}`,
          ]
        : [],
    ),
  );
