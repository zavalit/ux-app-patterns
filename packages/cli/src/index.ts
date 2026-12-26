import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import type {
  CheckResult,
  ExecutionStep,
  Materialisation,
  MaterialisationResult,
  TakenStep,
} from "@ux-app-patterns/execution-model";
import {
  findingsOf,
  loadSuite,
  type Registry,
  type Run,
} from "@ux-app-patterns/host";
import { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

export { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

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

type ReplayedPath = { steps: TakenStep[] } & Partial<
  Pick<MaterialisationResult, "unverified" | "assumed">
>;

/** What one run left behind: the path as it was taken, and how it ended. Nothing here is judged. */
export type ReportedRun = Pick<
  Run,
  "test" | "journey" | "caseId" | "executor" | "inputMode"
> & {
  steps: TakenStep[];
  replayed?: ReplayedPath;
  error?: string;
};

type PerformOptions = Readonly<{
  materialise: boolean;
  replay: boolean;
  outDir: string;
  pauseMs: number;
  report?: string;
}>;

function printStep(step: ExecutionStep) {
  const { canonicalFailure } = step;
  console.log(step.trace());
  if (canonicalFailure)
    console.log(
      `   canonical failed (${canonicalFailure.message}): continued with the fallback`,
    );
}

/** Only what live and replayed steps have in common, so both are reported alike. */
const takenOf = ({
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

async function executeLive(
  run: Run,
  steps: TakenStep[],
  pauseMs: number,
): Promise<string> {
  return run.execute(async (step) => {
    steps.push(takenOf(step));
    printStep(step);
    for (const check of step.checks ?? []) console.log(formatCheck(check));
    if (pauseMs > 0) await pause(pauseMs);
  });
}

async function materialiseTo(
  artifactPath: string,
  run: Run,
  steps: TakenStep[],
): Promise<void> {
  const materialisation = await run.materialise((step) => {
    steps.push(takenOf(step));
    printStep(step);
  });
  writeJson(artifactPath, materialisation);
  console.log(`Materialised ${artifactPath}`);
}

async function replayFrom(
  artifactPath: string,
  run: Run,
  steps: TakenStep[],
): Promise<Omit<ReplayedPath, "steps">> {
  if (!existsSync(artifactPath))
    throw new Error(
      `Materialisation artifact not found: ${artifactPath}. Run with --materialise first (or --materialise --replay).`,
    );
  const { checks, ...result } = await run.verify(
    JSON.parse(readFileSync(artifactPath, "utf8")) as Materialisation,
    (step) => steps.push(takenOf(step)),
  );
  for (const check of checks) console.log(formatCheck(check));
  console.log("Replay completed", result);
  return { unverified: result.unverified, assumed: result.assumed };
}

/** Prints how a run ended, and returns whether it is free of findings. */
function conclude(run: Run, steps: readonly TakenStep[], reason: string) {
  const findings = findingsOf(run, checksOf(steps));
  for (const finding of findings) console.log(`✗ ${finding}`);
  if (!findings.length) console.log(`✓ ${reason}`);
  return !findings.length;
}

/** Performs one run as far as it gets: `entry` keeps the path, also when this rejects. */
async function performRun(
  run: Run,
  entry: ReportedRun,
  { materialise, replay, outDir, pauseMs }: PerformOptions,
): Promise<boolean> {
  if (!materialise && !replay)
    return conclude(
      run,
      entry.steps,
      await executeLive(run, entry.steps, pauseMs),
    );
  const artifactPath = resolve(outDir, artifactFileName(run));
  if (materialise) await materialiseTo(artifactPath, run, entry.steps);
  if (!replay) return true;
  const steps: TakenStep[] = [];
  entry.replayed = { steps };
  entry.replayed = { steps, ...(await replayFrom(artifactPath, run, steps)) };
  return conclude(run, steps, "Replayed");
}

/** Performs every run, then rejects if any could not be completed or a check has a finding or never ran. */
export async function performRuns(
  runs: readonly Run[],
  options: PerformOptions,
): Promise<void> {
  const problems: string[] = [];
  const reported: ReportedRun[] = [];

  for (const run of runs) {
    const header = formatRunHeader(run);
    console.log(`\n── ${header}`);
    const { test, journey, caseId, executor, inputMode } = run;
    const entry: ReportedRun = {
      test,
      journey,
      executor,
      inputMode,
      ...(caseId !== undefined && { caseId }),
      steps: [],
    };
    reported.push(entry);
    try {
      if (!(await performRun(run, entry, options))) problems.push(header);
    } catch (error) {
      entry.error = error instanceof Error ? error.message : String(error);
      console.log(`✗ ${entry.error}`);
      problems.push(`${header}: ${entry.error}`);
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
    const allRuns = loadSuite(suitePath, registry);
    const runs = filterRuns(allRuns, options);

    if (!runs.length) {
      const available = [...new Set(allRuns.map((run) => run.test))].join(", ");
      throw new Error(
        `No runs matched the given filters. Available tests: ${available || "none"}`,
      );
    }

    if (options.list) {
      for (const run of runs) console.log(formatRunHeader(run));
      return;
    }

    const isHeaded = process.env.HEADLESS === "false";
    await performRuns(runs, {
      materialise: options.materialise,
      replay: options.replay,
      outDir: resolve(cwd, options.outDir),
      ...(options.report !== undefined && {
        report: resolve(cwd, options.report),
      }),
      pauseMs: options.pauseMs ?? (isHeaded ? 700 : 0),
    });
  } finally {
    stopServer?.();
    if (previousHeadless === undefined) delete process.env.HEADLESS;
    else process.env.HEADLESS = previousHeadless;
    if (previousBaseUrl === undefined) delete process.env.BASE_URL;
    else process.env.BASE_URL = previousBaseUrl;
  }
}
