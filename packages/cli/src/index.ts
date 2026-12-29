import { resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertNever,
  type ArtifactRef,
  type CheckResult,
  type ExecutionOutcome,
  type ExecutionStep,
  type FailedStep,
  type MaterialisationOutcome,
  type PerformedAction,
} from "@ux-app-patterns/execution-model";
import {
  beginExecution,
  executeRun,
  findingsOf,
  finishExecution,
  loadSuite,
  materialiseRun,
  planScope,
  replayRun,
  skipScope,
  writtenMaterialisationPath,
  type EvidenceSuiteTarget,
  type MaterialiseResult,
  type Registry,
  type Run,
  type SessionAttempt,
} from "@ux-app-patterns/host";
import { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

export { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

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

function failRun(
  header: string,
  message: string,
  artifacts: readonly ArtifactRef[] = [],
  lifecycleErrors?: readonly string[],
  failedStep?: FailedStep,
): string {
  printFailedStep(failedStep);
  printArtifacts(artifacts, lifecycleErrors);
  console.log(`✗ ${message}`);
  return `${header}: ${message}`;
}

function presentLive(
  run: Run,
  attempt: SessionAttempt<ExecutionOutcome>,
): string | undefined {
  const header = formatRunHeader(run);
  if (attempt.kind === "rejected")
    return failRun(header, attempt.error.message);
  const { session } = attempt;
  if (session.kind === "failed") {
    return failRun(
      header,
      session.error.message,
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
        session.artifacts,
        session.lifecycleErrors,
        outcome.failedStep,
      );
    case "completed": {
      const checks = outcome.steps.flatMap(({ checks = [] }) => checks);
      const findings = findingsOf(run, checks);
      printArtifacts(session.artifacts, session.lifecycleErrors);
      printVerdict(findings, outcome.summary);
      return findings.length ? header : undefined;
    }
    default:
      return assertNever(outcome, "Unexpected execution outcome");
  }
}

function presentMaterialise(
  run: Run,
  attempt: SessionAttempt<MaterialiseResult>,
): string | undefined {
  const header = formatRunHeader(run);
  if (attempt.kind === "rejected")
    return failRun(header, attempt.error.message);
  const { session } = attempt;
  if (session.kind === "failed") {
    return failRun(
      header,
      session.error.message,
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
        session.artifacts,
        session.lifecycleErrors,
        outcome.failedStep,
      );
    case "completed":
      if (outcome.write.kind === "failed") {
        return failRun(
          header,
          outcome.write.error.message,
          session.artifacts,
          session.lifecycleErrors,
        );
      }
      console.log(`Materialised ${outcome.write.path}`);
      printArtifacts(session.artifacts, session.lifecycleErrors);
      return undefined;
    default:
      return assertNever(outcome, "Unexpected materialise outcome");
  }
}

function presentReplay(
  run: Run,
  attempt: SessionAttempt<MaterialisationOutcome>,
): string | undefined {
  const header = formatRunHeader(run);
  if (attempt.kind === "rejected")
    return failRun(header, attempt.error.message);
  const { session } = attempt;
  if (session.kind === "failed") {
    return failRun(
      header,
      session.error.message,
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
        session.artifacts,
        session.lifecycleErrors,
        outcome.failedStep,
      );
    case "completed": {
      const { checks, ...result } = outcome.result;
      const findings = findingsOf(run, checks);
      for (const check of checks) console.log(formatCheck(check));
      console.log("Replay completed", result);
      printArtifacts(session.artifacts, session.lifecycleErrors);
      printVerdict(findings, "Replayed");
      return findings.length ? header : undefined;
    }
    default:
      return assertNever(outcome, "Unexpected replay outcome");
  }
}

function printRunHeader(run: Run) {
  console.log(`\n── ${formatRunHeader(run)}`);
}

const materialisationPathOf = (outDir: string, run: Run): string =>
  resolve(outDir, artifactFileName(run));

/**
 * Plans all items, then performs them one after another. An unexpected error stops the
 * sequence and is returned next to the outputs that came before it.
 */
async function inSequence<T, O>(
  plan: () => readonly T[],
  perform: (item: T) => Promise<O>,
): Promise<Readonly<{ outputs: readonly O[]; failure?: Error }>> {
  const outputs: O[] = [];
  try {
    for (const item of plan()) outputs.push(await perform(item));
    return { outputs };
  } catch (cause) {
    const failure = cause instanceof Error ? cause : new Error(String(cause));
    return { outputs, failure };
  }
}

const performLive = (runs: readonly Run[]) =>
  inSequence(
    () =>
      runs.map((run) => ({
        run,
        scope: planScope(run.allocateScope("execute")),
      })),
    async ({ run, scope }) => {
      const { output, errors } = await executeRun(run, scope);
      printRunHeader(run);
      printEvidenceErrors(errors);
      return { problem: presentLive(run, output), errors };
    },
  );

const performMaterialise = (runs: readonly Run[], outDir: string) =>
  inSequence(
    () =>
      runs.map((run) => ({
        run,
        path: materialisationPathOf(outDir, run),
        scope: planScope(run.allocateScope("materialise")),
      })),
    async ({ run, path, scope }) => {
      const { output, errors } = await materialiseRun(run, scope, path);
      printRunHeader(run);
      printEvidenceErrors(errors);
      return { problem: presentMaterialise(run, output), errors };
    },
  );

const performReplay = (runs: readonly Run[], outDir: string) =>
  inSequence(
    () =>
      runs.map((run) => ({
        run,
        path: materialisationPathOf(outDir, run),
        scope: planScope(run.allocateScope("replay")),
      })),
    async ({ run, path, scope }) => {
      const { output, errors } = await replayRun(run, scope, path);
      printRunHeader(run);
      printEvidenceErrors(errors);
      return { problem: presentReplay(run, output), errors };
    },
  );

/** Replays each document right after writing it; what was not written is not replayed. */
const performMaterialiseAndReplay = (runs: readonly Run[], outDir: string) =>
  inSequence(
    () =>
      runs.map((run) => ({
        run,
        path: materialisationPathOf(outDir, run),
        materialiseScope: planScope(run.allocateScope("materialise")),
        replayScope: planScope(run.allocateScope("replay")),
      })),
    async ({ run, path, materialiseScope, replayScope }) => {
      const materialised = await materialiseRun(run, materialiseScope, path);
      const written = writtenMaterialisationPath(materialised.output);
      const replayed =
        written === undefined
          ? { output: undefined, errors: skipScope(replayScope) }
          : await replayRun(run, replayScope, written);
      printRunHeader(run);
      printEvidenceErrors(materialised.errors);
      const materialiseProblem = presentMaterialise(run, materialised.output);
      printEvidenceErrors(replayed.errors);
      const replayProblem =
        replayed.output && presentReplay(run, replayed.output);
      return {
        problem: replayProblem ?? materialiseProblem,
        errors: [...materialised.errors, ...replayed.errors],
      };
    },
  );

const listed = (title: string, lines: readonly string[]): readonly string[] =>
  lines.length
    ? [`${title}:\n${lines.map((line) => `  ${line}`).join("\n")}`]
    : [];

/** Performs the requested operations for every run and rejects if any of them had a problem. */
export async function performRuns(
  runs: readonly Run[],
  { suite, materialise, replay, outDir }: PerformOptions,
): Promise<void> {
  const perform = materialise
    ? replay
      ? performMaterialiseAndReplay
      : performMaterialise
    : replay
      ? performReplay
      : performLive;

  beginExecution(suite);
  const { outputs, failure } = await perform(runs, outDir);
  const unfinished = finishExecution(
    suite,
    failure ? "interrupted" : "finished",
  );
  console.log(`\nEvidence: ${suite.rootDir}`);

  const problems = outputs.flatMap(({ problem }) => problem ?? []);
  const errors = [...outputs.flatMap((output) => output.errors), ...unfinished];
  const report = [
    ...listed(`\n${problems.length} of ${runs.length} runs failed`, problems),
    ...(failure ? [failure.message] : []),
    ...listed("Evidence persistence failed", errors),
  ];
  if (report.length)
    throw new Error(report.join("\n"), failure && { cause: failure });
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
    });
  } finally {
    stopServer?.();
    if (previousHeadless === undefined) delete process.env.HEADLESS;
    else process.env.HEADLESS = previousHeadless;
    if (previousBaseUrl === undefined) delete process.env.BASE_URL;
    else process.env.BASE_URL = previousBaseUrl;
  }
}
