import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertNever,
  type ArtifactRef,
  type CheckResult,
  type ExecutionStep,
  type FailedStep,
  type Materialisation,
  type PerformedAction,
} from "@ux-app-patterns/execution-model";
import {
  emptyRunReport,
  encodeLiveExecutionNotStarted,
  encodeLiveExecutionOutcome,
  encodeMaterialiseNotStarted,
  encodeMaterialiseOutcome,
  encodeReplayNotStarted,
  encodeReplayOutcome,
  failedRunReport,
  loadSuite,
  openEvidenceStore,
  runIdentityOf,
  summarizeExecution,
  summarizeMaterialisation,
  summarizeReplay,
  withReplay,
  type EvidenceStore,
  type ExecutionScope,
  type LoadedSuite,
  type PersistedOutcome,
  type Registry,
  type Run,
  type RunReport,
} from "@ux-app-patterns/host";
import { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

export { parseCliArgs, USAGE, type CliOptions } from "./args.ts";
export type { RunReport } from "@ux-app-patterns/host";

function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
}

export function artifactFileName(
  run: Pick<Run, "test" | "journey" | "inputMode" | "caseId">,
): string {
  const parts = [run.test, run.journey, run.inputMode];
  if (run.caseId !== undefined) parts.push(sanitizeSegment(run.caseId));
  return `${parts.join("--")}.json`;
}

export function filterRuns(
  runs: readonly Run[],
  options: Pick<
    CliOptions,
    "tests" | "journeys" | "executors" | "inputModes" | "cases"
  >,
): readonly Run[] {
  return runs.filter((run) => {
    if (options.tests.length && !options.tests.includes(run.test)) return false;
    if (options.journeys.length && !options.journeys.includes(run.journey))
      return false;
    if (options.executors.length && !options.executors.includes(run.executor))
      return false;
    if (
      options.inputModes.length &&
      !options.inputModes.includes(run.inputMode)
    )
      return false;
    if (
      options.cases.length &&
      (!run.caseId ||
        !options.cases.some((needle) => run.caseId!.includes(needle)))
    )
      return false;
    return true;
  });
}

async function loadRegistry(
  pluginPaths: readonly string[],
  cwd: string,
): Promise<Registry> {
  const merged: Record<string, Registry[string]> = {};
  for (const specifier of pluginPaths) {
    const target = pathToFileURL(resolve(cwd, specifier)).href;
    const loaded = (await import(target)) as Record<string, unknown>;
    const exported = (loaded.registry ?? loaded.default) as
      Registry | undefined;
    if (!exported || typeof exported !== "object")
      throw new Error(
        `Plugin module ${specifier} must export a Registry as \`registry\` or default`,
      );
    Object.assign(merged, exported);
  }
  return merged;
}

async function startStaticServer(
  serveDir: string,
): Promise<Readonly<{ address: string; stop: () => void }>> {
  const server: ChildProcess = spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("bin.js", import.meta.resolve("sirv-cli/package.json")),
      ),
      serveDir,
      "--port",
      "4520",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const stop = () => {
    if (!server.killed) server.kill();
  };
  try {
    if (!server.stdout)
      throw new Error("Static server stdout is not available");
    for await (const chunk of server.stdout.iterator({
      destroyOnReturn: false,
    })) {
      const [address] = /http:\/\/localhost:\d+/.exec(String(chunk)) ?? [];
      if (address) return { address, stop };
    }
    throw new Error(`Failed to start static server for ${serveDir}`);
  } catch (error) {
    stop();
    throw error;
  }
}

function formatRunHeader(run: Run): string {
  const suffix = run.caseId ? ` [${run.caseId}]` : "";
  return `${run.test} / ${run.journey} (${run.executor} · ${run.inputMode})${suffix}`;
}

function formatCheck(check: CheckResult): string {
  return `   check ${check.checkId} (${check.kind}): ${check.status}${check.message ? ` — ${check.message}` : ""}`;
}

type PerformOptions = Readonly<{
  materialise: boolean;
  replay: boolean;
  outDir: string;
  report?: string;
  evidence?: Pick<LoadedSuite, "executionId" | "rootDir" | "manifestPath">;
}>;

type PlannedRunScopes = Readonly<{
  execute?: ExecutionScope;
  materialise?: ExecutionScope;
  replay?: ExecutionScope;
}>;

function printStep(step: ExecutionStep) {
  const { canonicalFailure } = step;
  console.log(step.trace);
  if (canonicalFailure)
    console.log(
      `   canonical failed (${canonicalFailure.message}): continued with the fallback`,
    );
}

function formatAction({
  kind,
  role,
  name,
  value,
  detail,
}: PerformedAction): string {
  return `${kind}${detail ? ` (${detail})` : ""}${role ? ` ${role}` : ""}${name ? ` "${name}"` : ""}${value === undefined ? "" : ` with "${value}"`}`;
}

function printFailedStep(failedStep?: FailedStep) {
  if (!failedStep) return;
  if (failedStep.performed.length)
    console.log(
      `   performed before failure (${failedStep.relationship}): ${failedStep.performed.map(formatAction).join(", ")}`,
    );
  if (failedStep.canonicalFailure)
    console.log(
      `   canonical failed (${failedStep.canonicalFailure.message}): continued with the fallback`,
    );
}

function formatArtifactMeta(artifact: ArtifactRef): string {
  const producer = artifact.producer
    ? ` · ${artifact.producer.name}${artifact.producer.version ? ` ${artifact.producer.version}` : ""}`
    : "";
  return `[${artifact.contract}${producer}]`;
}

function printArtifacts(
  artifacts: readonly ArtifactRef[],
  lifecycleErrors?: readonly string[],
) {
  for (const artifact of artifacts)
    console.log(
      `   artifact ${formatArtifactMeta(artifact)}: ${artifact.path}`,
    );
  for (const error of lifecycleErrors ?? [])
    console.log(`   lifecycle error: ${error}`);
}

function recordScopeEvidence(
  store: EvidenceStore | undefined,
  scope: ExecutionScope | undefined,
  outcome: PersistedOutcome,
  artifacts: readonly ArtifactRef[] = [],
) {
  if (!store || !scope) return;
  const outcomeSaved = store.persistOutcome(scope, outcome);
  const artifactsSaved = artifacts.length
    ? store.recordArtifacts(scope, artifacts)
    : { ok: true as const };
  if (outcomeSaved.ok && artifactsSaved.ok) store.completeScope(scope);
  else store.interruptScope(scope);
  if (!outcomeSaved.ok) console.log(`   evidence error: ${outcomeSaved.error}`);
  if (!artifactsSaved.ok)
    console.log(`   evidence error: ${artifactsSaved.error}`);
}

function printVerdict(findings: readonly string[], okMessage: string) {
  for (const finding of findings) console.log(`✗ ${finding}`);
  if (!findings.length) console.log(`✓ ${okMessage}`);
}

type RunResult = Readonly<{
  problem?: string;
  report: RunReport;
}>;

/** Performs one run, persisting scoped evidence automatically and building its RunReport. */
async function performRun(
  run: Run,
  header: string,
  { materialise, replay, outDir }: PerformOptions,
  planned: PlannedRunScopes,
  store?: EvidenceStore,
): Promise<RunResult> {
  const runIdentity = runIdentityOf(run);

  if (!materialise && !replay) {
    const scope = planned.execute;
    if (store && scope) store.beginScope(scope);
    let session;
    try {
      session = await run.execute(scope ? { scope } : undefined);
    } catch (error) {
      if (scope)
        recordScopeEvidence(
          store,
          scope,
          encodeLiveExecutionNotStarted(scope, runIdentity, error),
        );
      const report = failedRunReport(run, error);
      console.log(`✗ ${report.error}`);
      return { problem: `${header}: ${report.error}`, report };
    }
    if (scope)
      recordScopeEvidence(
        store,
        scope,
        encodeLiveExecutionOutcome(scope, runIdentity, session),
        session.artifacts,
      );
    const report = summarizeExecution(run, session);
    if (session.kind === "failed") {
      printArtifacts(session.artifacts, session.lifecycleErrors);
      console.log(`✗ ${session.error.message}`);
      return { problem: `${header}: ${session.error.message}`, report };
    }
    const outcome = session.result;
    for (const step of outcome.steps) {
      printStep(step);
      for (const check of step.checks ?? []) console.log(formatCheck(check));
    }
    switch (outcome.kind) {
      case "failed":
        printFailedStep(outcome.failedStep);
        printArtifacts(session.artifacts, session.lifecycleErrors);
        console.log(`✗ ${outcome.error.message}`);
        return { problem: `${header}: ${outcome.error.message}`, report };
      case "completed":
        printArtifacts(session.artifacts, session.lifecycleErrors);
        printVerdict(report.findings, outcome.summary);
        return {
          ...(report.status === "passed" ? {} : { problem: header }),
          report,
        };
      default:
        return assertNever(outcome, "Unexpected execution outcome");
    }
  }

  const artifactPath = resolve(outDir, artifactFileName(run));
  let baseReport: RunReport = emptyRunReport(run);
  if (materialise) {
    const matScope = planned.materialise;
    if (store && matScope) store.beginScope(matScope);
    let session;
    try {
      session = await run.materialise(
        matScope ? { scope: matScope } : undefined,
      );
    } catch (error) {
      if (matScope)
        recordScopeEvidence(
          store,
          matScope,
          encodeMaterialiseNotStarted(matScope, runIdentity, error),
        );
      if (store && planned.replay) store.skipScope(planned.replay);
      const report = failedRunReport(run, error);
      console.log(`✗ ${report.error}`);
      return { problem: `${header}: ${report.error}`, report };
    }
    baseReport = summarizeMaterialisation(run, session);
    if (session.kind === "failed") {
      if (matScope)
        recordScopeEvidence(
          store,
          matScope,
          encodeMaterialiseOutcome(matScope, runIdentity, session),
          session.artifacts,
        );
      if (store && planned.replay) store.skipScope(planned.replay);
      printArtifacts(session.artifacts, session.lifecycleErrors);
      console.log(`✗ ${session.error.message}`);
      return {
        problem: `${header}: ${session.error.message}`,
        report: baseReport,
      };
    }
    const outcome = session.result;
    for (const step of outcome.steps) printStep(step);
    switch (outcome.kind) {
      case "failed":
        if (matScope)
          recordScopeEvidence(
            store,
            matScope,
            encodeMaterialiseOutcome(matScope, runIdentity, session),
            session.artifacts,
          );
        if (store && planned.replay) store.skipScope(planned.replay);
        printFailedStep(outcome.failedStep);
        printArtifacts(session.artifacts, session.lifecycleErrors);
        console.log(`✗ ${outcome.error.message}`);
        return {
          problem: `${header}: ${outcome.error.message}`,
          report: baseReport,
        };
      case "completed":
        try {
          writeJson(artifactPath, outcome.materialisation);
        } catch (error) {
          if (matScope)
            recordScopeEvidence(
              store,
              matScope,
              encodeMaterialiseOutcome(matScope, runIdentity, session, {
                operationalError: error,
              }),
              session.artifacts,
            );
          if (store && planned.replay) store.skipScope(planned.replay);
          const report = failedRunReport(run, error, baseReport);
          printArtifacts(session.artifacts, session.lifecycleErrors);
          console.log(`✗ ${report.error}`);
          return { problem: `${header}: ${report.error}`, report };
        }
        if (matScope)
          recordScopeEvidence(
            store,
            matScope,
            encodeMaterialiseOutcome(matScope, runIdentity, session, {
              materialisationPath: artifactPath,
            }),
            session.artifacts,
          );
        baseReport = { ...baseReport, materialisationPath: artifactPath };
        console.log(`Materialised ${artifactPath}`);
        printArtifacts(session.artifacts, session.lifecycleErrors);
        break;
      default:
        return assertNever(outcome, "Unexpected materialise outcome");
    }
  }
  if (!replay) return { report: baseReport };

  const replayScope = planned.replay;
  if (store && replayScope) store.beginScope(replayScope);
  try {
    if (!existsSync(artifactPath))
      throw new Error(
        `Materialisation artifact not found: ${artifactPath}. Run with --materialise first (or --materialise --replay).`,
      );
    const materialisation = JSON.parse(
      readFileSync(artifactPath, "utf8"),
    ) as Materialisation;
    const session = await run.verify(
      materialisation,
      replayScope ? { scope: replayScope } : undefined,
    );
    if (replayScope)
      recordScopeEvidence(
        store,
        replayScope,
        encodeReplayOutcome(replayScope, runIdentity, session, {
          materialisationPath: artifactPath,
        }),
        session.artifacts,
      );
    const replayed = summarizeReplay(run, session, artifactPath);
    const report = withReplay(baseReport, replayed);
    if (session.kind === "failed") {
      printArtifacts(session.artifacts, session.lifecycleErrors);
      console.log(`✗ ${session.error.message}`);
      return { problem: `${header}: ${session.error.message}`, report };
    }
    const outcome = session.result;
    switch (outcome.kind) {
      case "failed":
        printFailedStep(outcome.failedStep);
        printArtifacts(session.artifacts, session.lifecycleErrors);
        console.log(`✗ ${outcome.error.message}`);
        return { problem: `${header}: ${outcome.error.message}`, report };
      case "completed": {
        const { checks, ...result } = outcome.result;
        for (const check of checks) console.log(formatCheck(check));
        console.log("Replay completed", result);
        printArtifacts(session.artifacts, session.lifecycleErrors);
        printVerdict(replayed.findings, "Replayed");
        return {
          ...(report.status === "passed" ? {} : { problem: header }),
          report,
        };
      }
      default:
        return assertNever(outcome, "Unexpected replay outcome");
    }
  } catch (error) {
    if (replayScope)
      recordScopeEvidence(
        store,
        replayScope,
        encodeReplayNotStarted(replayScope, runIdentity, error, artifactPath),
      );
    const report = failedRunReport(run, error, baseReport);
    console.log(`✗ ${report.error}`);
    return { problem: `${header}: ${report.error}`, report };
  }
}

/** Performs every run, automatically aggregates evidence, then rejects if any run failed. */
export async function performRuns(
  runs: readonly Run[],
  options: PerformOptions,
): Promise<void> {
  const problems: string[] = [];
  const reported: RunReport[] = [];

  const plannedByRun: PlannedRunScopes[] = runs.map((run) => {
    if (!options.evidence) return {};
    if (!options.materialise && !options.replay)
      return { execute: run.allocateScope("execute") };
    return {
      ...(options.materialise && {
        materialise: run.allocateScope("materialise"),
      }),
      ...(options.replay && { replay: run.allocateScope("replay") }),
    };
  });

  const plannedScopeIds = plannedByRun.flatMap((plan) => [
    ...(plan.execute ? [plan.execute.id] : []),
    ...(plan.materialise ? [plan.materialise.id] : []),
    ...(plan.replay ? [plan.replay.id] : []),
  ]);

  const store = options.evidence
    ? openEvidenceStore(options.evidence, plannedScopeIds)
    : undefined;

  try {
    for (let i = 0; i < runs.length; i++) {
      const run = runs[i]!;
      const planned = plannedByRun[i]!;
      const header = formatRunHeader(run);
      console.log(`\n── ${header}`);
      let result: RunResult;
      try {
        result = await performRun(run, header, options, planned, store);
      } catch (error) {
        const report = failedRunReport(run, error);
        console.log(`✗ ${report.error}`);
        result = { problem: `${header}: ${report.error}`, report };
      }
      reported.push(result.report);
      if (result.problem) problems.push(result.problem);
    }
  } finally {
    if (store) {
      const finalized = store.finalize();
      if (!finalized.ok) console.log(`\nEvidence error: ${finalized.error}`);
      console.log(`\nEvidence manifest: ${store.manifestPath}`);
    }
  }

  if (options.report) writeJson(options.report, reported);
  if (problems.length)
    throw new Error(
      `\n${problems.length} of ${runs.length} runs failed:\n${problems.map((problem) => `  ${problem}`).join("\n")}`,
    );
}

export async function runCli(
  argv: readonly string[],
  cwd: string = process.cwd(),
): Promise<void> {
  const options = parseCliArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const suitePath = resolve(cwd, options.suite!);
  const previousHeadless = process.env.HEADLESS;
  const previousBaseUrl = process.env.BASE_URL;
  let stopServer: (() => void) | undefined;

  try {
    if (options.headed) process.env.HEADLESS = "false";
    if (options.baseUrl !== undefined) process.env.BASE_URL = options.baseUrl;
    if (options.serveDir !== undefined && !options.list) {
      const server = await startStaticServer(resolve(cwd, options.serveDir));
      stopServer = server.stop;
      process.env.BASE_URL = server.address;
    }

    const registry = await loadRegistry(options.plugins, cwd);
    const suite = loadSuite(suitePath, registry, {
      artifactsDir: resolve(cwd, options.artifactsDir ?? ".mesh/runs"),
    });
    const runs = filterRuns(suite.runs, options);

    if (!runs.length) {
      const available = [...new Set(suite.runs.map((run) => run.test))].join(
        ", ",
      );
      throw new Error(
        `No runs matched the given filters. Available tests: ${available || "none"}`,
      );
    }

    if (options.list) {
      for (const run of runs) console.log(formatRunHeader(run));
      return;
    }

    await performRuns(runs, {
      materialise: options.materialise,
      replay: options.replay,
      outDir: resolve(cwd, options.outDir),
      evidence: suite,
      ...(options.report !== undefined && {
        report: resolve(cwd, options.report),
      }),
    });
  } finally {
    stopServer?.();
    if (previousHeadless === undefined) delete process.env.HEADLESS;
    else process.env.HEADLESS = previousHeadless;
    if (previousBaseUrl === undefined) delete process.env.BASE_URL;
    else process.env.BASE_URL = previousBaseUrl;
  }
}
