import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertNever,
  type ArtifactRef,
  type CheckResult,
  type ExecutionStep,
  type FailedStep,
  type PerformedAction,
} from "@ux-app-patterns/execution-model";
import {
  emptyRunReport,
  executeSuite,
  failedRunReport,
  loadSuite,
  summarizeExecution,
  summarizeMaterialisation,
  summarizeReplay,
  withReplay,
  type EvidenceSuiteTarget,
  type ExecutionMode,
  type LiveRunResult,
  type MaterialiseRunResult,
  type Registry,
  type ReplayRunResult,
  type Run,
  type RunReport,
  type SuiteRunResult,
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
  suite: EvidenceSuiteTarget;
  materialise: boolean;
  replay: boolean;
  outDir: string;
  report?: string;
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

function printEvidenceErrors(errors: readonly string[]) {
  for (const error of errors) console.log(`   evidence error: ${error}`);
}

function printVerdict(findings: readonly string[], okMessage: string) {
  for (const finding of findings) console.log(`✗ ${finding}`);
  if (!findings.length) console.log(`✓ ${okMessage}`);
}

type RunResult = Readonly<{
  problem?: string;
  report: RunReport;
}>;

function failRun(
  header: string,
  message: string,
  report: RunReport,
  artifacts: readonly ArtifactRef[] = [],
  lifecycleErrors?: readonly string[],
  failedStep?: FailedStep,
): RunResult {
  printFailedStep(failedStep);
  printArtifacts(artifacts, lifecycleErrors);
  console.log(`✗ ${message}`);
  return { problem: `${header}: ${message}`, report };
}

function presentLive(
  header: string,
  { run, attempt, evidenceErrors }: LiveRunResult,
): RunResult {
  printEvidenceErrors(evidenceErrors);
  if (attempt.kind === "rejected") {
    const report = failedRunReport(run, attempt.error);
    return failRun(header, report.error!, report);
  }
  const { session } = attempt;
  const report = summarizeExecution(run, session);
  if (session.kind === "failed") {
    return failRun(
      header,
      session.error.message,
      report,
      session.artifacts,
      session.lifecycleErrors,
    );
  }
  const outcome = session.result;
  for (const step of outcome.steps) {
    printStep(step);
    for (const check of step.checks ?? []) console.log(formatCheck(check));
  }
  switch (outcome.kind) {
    case "failed":
      return failRun(
        header,
        outcome.error.message,
        report,
        session.artifacts,
        session.lifecycleErrors,
        outcome.failedStep,
      );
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

function presentMaterialise(
  header: string,
  { run, attempt, evidenceErrors }: MaterialiseRunResult,
): RunResult {
  printEvidenceErrors(evidenceErrors);
  if (attempt.kind === "rejected") {
    const report = failedRunReport(run, attempt.error);
    return failRun(header, report.error!, report);
  }
  const { session } = attempt;
  const baseReport = summarizeMaterialisation(run, session);
  if (session.kind === "failed") {
    return failRun(
      header,
      session.error.message,
      baseReport,
      session.artifacts,
      session.lifecycleErrors,
    );
  }
  const outcome = session.result;
  for (const step of outcome.steps) printStep(step);
  switch (outcome.kind) {
    case "failed":
      return failRun(
        header,
        outcome.error.message,
        baseReport,
        session.artifacts,
        session.lifecycleErrors,
        outcome.failedStep,
      );
    case "completed":
      if (outcome.write.kind === "failed") {
        const report = failedRunReport(run, outcome.write.error, baseReport);
        return failRun(
          header,
          report.error!,
          report,
          session.artifacts,
          session.lifecycleErrors,
        );
      }
      console.log(`Materialised ${outcome.write.path}`);
      printArtifacts(session.artifacts, session.lifecycleErrors);
      return {
        report: { ...baseReport, materialisationPath: outcome.write.path },
      };
    default:
      return assertNever(outcome, "Unexpected materialise outcome");
  }
}

function presentReplay(
  header: string,
  { run, materialisationPath, attempt, evidenceErrors }: ReplayRunResult,
  baseReport: RunReport,
): RunResult {
  printEvidenceErrors(evidenceErrors);
  if (attempt.kind === "rejected") {
    const report = failedRunReport(run, attempt.error, baseReport);
    return failRun(header, report.error!, report);
  }
  const { session } = attempt;
  const replayed = summarizeReplay(run, session, materialisationPath);
  const report = withReplay(baseReport, replayed);
  if (session.kind === "failed") {
    return failRun(
      header,
      session.error.message,
      report,
      session.artifacts,
      session.lifecycleErrors,
    );
  }
  const outcome = session.result;
  switch (outcome.kind) {
    case "failed":
      return failRun(
        header,
        outcome.error.message,
        report,
        session.artifacts,
        session.lifecycleErrors,
        outcome.failedStep,
      );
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
}

function presentRun(item: SuiteRunResult): RunResult {
  const header = formatRunHeader(item.run);
  console.log(`\n── ${header}`);
  switch (item.kind) {
    case "live":
      return presentLive(header, item);
    case "materialise":
      return presentMaterialise(header, item);
    case "replay":
      return presentReplay(header, item, emptyRunReport(item.run));
    case "materialise-and-replay": {
      const mat = presentMaterialise(header, item.materialise);
      if (item.replay.kind === "replay")
        return presentReplay(header, item.replay, mat.report);
      printEvidenceErrors(item.replay.evidenceErrors);
      return mat;
    }
    default:
      return assertNever(item, "Unexpected suite run result");
  }
}

function executionModeOf({
  materialise,
  replay,
  outDir,
}: Pick<PerformOptions, "materialise" | "replay" | "outDir">): ExecutionMode {
  if (!materialise && !replay) return { kind: "live" };
  const materialisationPathOf = (run: Run) =>
    resolve(outDir, artifactFileName(run));
  if (materialise && replay)
    return { kind: "materialise-and-replay", materialisationPathOf };
  return {
    kind: materialise ? "materialise" : "replay",
    materialisationPathOf,
  };
}

/** Performs every run through the host's evidence-aggregating suite execution pipeline. */
export async function performRuns(
  runs: readonly Run[],
  options: PerformOptions,
): Promise<void> {
  const problems: string[] = [];
  const reported: RunReport[] = [];
  let persistenceError: unknown;

  try {
    for await (const item of executeSuite(
      options.suite,
      runs,
      executionModeOf(options),
    )) {
      const result = presentRun(item);
      reported.push(result.report);
      if (result.problem) problems.push(result.problem);
    }
  } catch (cause) {
    persistenceError = cause;
  } finally {
    if (reported.length || !persistenceError)
      console.log(`\nEvidence manifest: ${options.suite.manifestPath}`);
  }

  if (options.report && reported.length) writeJson(options.report, reported);
  if (problems.length && persistenceError) {
    const persistMsg =
      persistenceError instanceof Error
        ? persistenceError.message
        : String(persistenceError);
    throw new Error(
      `\n${problems.length} of ${runs.length} runs failed:\n${problems.map((problem) => `  ${problem}`).join("\n")}\n${persistMsg}`,
    );
  }
  if (persistenceError) throw persistenceError;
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
      suite,
      materialise: options.materialise,
      replay: options.replay,
      outDir: resolve(cwd, options.outDir),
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
