import { resolve } from "node:path";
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
  planRun,
  replayRun,
  skipScope,
  withPreparations,
  writtenMaterialisationPath,
  type ConfiguredRun,
  type LoadedSuite,
  type MaterialiseResult,
  type PreparationError,
  type ExecutionScope,
  type Run,
  type RunId,
  type RunIdentity,
  type SessionAttempt,
} from "@ux-app-patterns/host";
import { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

export { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
}

export function artifactFileName(
  run: Pick<Run, "test" | "journey" | "touchpoint" | "inputMode" | "caseId">,
): string {
  const parts = [run.test, run.journey];
  if (run.touchpoint !== undefined) parts.push(sanitizeSegment(run.touchpoint));
  parts.push(run.inputMode);
  if (run.caseId !== undefined) parts.push(sanitizeSegment(run.caseId));
  return `${parts.join("--")}.json`;
}

/** An empty filter matches everything, any other what contains one of its texts. */
const contains = (needles: readonly string[], text?: string): boolean =>
  !needles.length ||
  (text !== undefined && needles.some((needle) => text.includes(needle)));

/** The runs that match, and those that have to succeed before them. */
export function filterRuns<R extends RunIdentity>(
  runs: readonly R[],
  options: Pick<
    CliOptions,
    "tests" | "journeys" | "touchpoints" | "executors" | "inputModes" | "cases"
  >,
): readonly R[] {
  const matching = runs.filter((run) => {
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
    return (
      contains(options.touchpoints, run.touchpoint) &&
      contains(options.cases, run.caseId)
    );
  });
  // A run comes after the one it needs, so going backwards reaches all of them.
  const needed = runs.reduceRight<ReadonlySet<RunId>>(
    (ids, { id, after }) =>
      ids.has(id) && after !== undefined ? new Set([...ids, after]) : ids,
    new Set(matching.map(({ id }) => id)),
  );
  return runs.filter(({ id }) => needed.has(id));
}

function formatRunHeader(run: RunIdentity): string {
  const place = run.touchpoint ? ` at ${run.touchpoint}` : "";
  const suffix = run.caseId ? ` [${run.caseId}]` : "";
  return `${run.test} / ${run.journey}${place} (${run.executor} · ${run.inputMode})${suffix}`;
}

function formatCheck(check: CheckResult): string {
  return `   check ${check.checkId} (${check.kind}): ${check.status}${check.message ? ` — ${check.message}` : ""}`;
}

type PerformOptions = Readonly<{
  suite: Pick<LoadedSuite, "executionId" | "rootDir" | "preparations">;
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

/** A run with everything that was planned for it. */
type Planned = Readonly<{ run: Run; scopes: readonly ExecutionScope[] }>;

type Output =
  /** `problem` says what went wrong, if anything did. */
  | Readonly<{
      kind: "performed";
      problem: string | undefined;
      errors: readonly string[];
    }>
  | Readonly<{ kind: "skipped"; header: string; errors: readonly string[] }>;

function skipRun({ run, scopes }: Planned): Output {
  printRunHeader(run);
  const errors = scopes.flatMap(skipScope);
  printEvidenceErrors(errors);
  console.log("- Not performed, because the run before it did not succeed");
  return { kind: "skipped", header: formatRunHeader(run), errors };
}

/**
 * Plans all items, then performs them one after another. One whose run needs an earlier run that
 * did not succeed is skipped. An unexpected error stops the sequence and is returned next to the
 * outputs that came before it.
 */
async function inSequence<T extends Planned>(
  plan: () => readonly T[],
  perform: (item: T) => Promise<Output>,
): Promise<Readonly<{ outputs: readonly Output[]; failure?: Error }>> {
  const outputs: Output[] = [];
  const succeeded = new Set<RunId>();
  try {
    for (const item of plan()) {
      const { id, after } = item.run;
      const output =
        after === undefined || succeeded.has(after)
          ? await perform(item)
          : skipRun(item);
      if (output.kind === "performed" && output.problem === undefined)
        succeeded.add(id);
      outputs.push(output);
    }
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
        scopes: [planRun(run, "execute")] as const,
      })),
    async ({ run, scopes: [scope] }) => {
      const { output, errors } = await executeRun(run, scope);
      printRunHeader(run);
      printEvidenceErrors(errors);
      return { kind: "performed", problem: presentLive(run, output), errors };
    },
  );

const performMaterialise = (runs: readonly Run[], outDir: string) =>
  inSequence(
    () =>
      runs.map((run) => ({
        run,
        path: materialisationPathOf(outDir, run),
        scopes: [planRun(run, "materialise")] as const,
      })),
    async ({ run, path, scopes: [scope] }) => {
      const { output, errors } = await materialiseRun(run, scope, path);
      printRunHeader(run);
      printEvidenceErrors(errors);
      return {
        kind: "performed",
        problem: presentMaterialise(run, output),
        errors,
      };
    },
  );

const performReplay = (runs: readonly Run[], outDir: string) =>
  inSequence(
    () =>
      runs.map((run) => ({
        run,
        path: materialisationPathOf(outDir, run),
        scopes: [planRun(run, "replay")] as const,
      })),
    async ({ run, path, scopes: [scope] }) => {
      const { output, errors } = await replayRun(run, scope, path);
      printRunHeader(run);
      printEvidenceErrors(errors);
      return { kind: "performed", problem: presentReplay(run, output), errors };
    },
  );

/** Replays each document right after writing it; what was not written is not replayed. */
const performMaterialiseAndReplay = (runs: readonly Run[], outDir: string) =>
  inSequence(
    () =>
      runs.map((run) => ({
        run,
        path: materialisationPathOf(outDir, run),
        scopes: [planRun(run, "materialise"), planRun(run, "replay")] as const,
      })),
    async ({ run, path, scopes: [materialiseScope, replayScope] }) => {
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
        kind: "performed",
        problem: replayProblem ?? materialiseProblem,
        errors: [...materialised.errors, ...replayed.errors],
      };
    },
  );

const listed = (title: string, lines: readonly string[]): readonly string[] =>
  lines.length
    ? [`${title}:\n${lines.map((line) => `  ${line}`).join("\n")}`]
    : [];

function formatPreparationError({
  id,
  kind,
  error: { message },
}: PreparationError): string {
  switch (kind) {
    case "not-provided":
      return `${id} provided nothing: ${message}`;
    case "release":
      return `${id} was not released: ${message}`;
    case "unexpected":
      return `${id} ended unexpectedly: ${message}`;
    default:
      return assertNever(kind, "Unexpected preparation error");
  }
}

/**
 * Performs the requested operations for every run, while what the suite prepares is available.
 * Rejects if a run or a preparation had a problem.
 */
export async function performRuns(
  runs: readonly ConfiguredRun[],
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
  if (suite.preparations.length)
    console.log(
      `Preparing ${suite.preparations.map(({ id }) => id).join(", ")}`,
    );
  const { dependents, preparationErrors, evidenceErrors } =
    await withPreparations(suite, async (provided) =>
      perform(
        runs.map((run) => run.bind(provided)),
        outDir,
      ),
    );
  const { outputs, failure } =
    dependents.kind === "returned"
      ? dependents.result
      : {
          outputs: [],
          failure: dependents.kind === "failed" ? dependents.error : undefined,
        };
  const unfinished = finishExecution(
    suite,
    dependents.kind === "returned" && !failure ? "finished" : "interrupted",
  );
  console.log(`\nEvidence: ${suite.rootDir}`);

  const problems = outputs.flatMap((output) =>
    output.kind === "performed" ? (output.problem ?? []) : [],
  );
  const skipped = outputs.flatMap((output) =>
    output.kind === "skipped" ? output.header : [],
  );
  const errors = [
    ...outputs.flatMap((output) => output.errors),
    ...evidenceErrors,
    ...unfinished,
  ];
  const report = [
    ...listed(`\n${problems.length} of ${runs.length} runs failed`, problems),
    ...listed("Not performed, because the run before did not succeed", skipped),
    ...(failure ? [failure.message] : []),
    ...listed(
      "Preparations failed",
      preparationErrors.map(formatPreparationError),
    ),
    ...listed("Evidence persistence failed", errors),
  ];
  const cause = failure ?? preparationErrors[0]?.error;
  if (report.length) throw new Error(report.join("\n"), cause && { cause });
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

  try {
    if (options.headed) process.env.HEADLESS = "false";
    if (options.baseUrl !== undefined) process.env.BASE_URL = options.baseUrl;

    const suite = await loadSuite(suitePath, {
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
    if (previousHeadless === undefined) delete process.env.HEADLESS;
    else process.env.HEADLESS = previousHeadless;
    if (previousBaseUrl === undefined) delete process.env.BASE_URL;
    else process.env.BASE_URL = previousBaseUrl;
  }
}
