import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  messageOf,
  type Emit,
  type Materialisation,
} from "@ux-app-patterns/execution-model";
import { loadSuite, type Registry, type Run } from "@ux-app-patterns/host";
import { parseCliArgs, USAGE, type CliOptions } from "./args.ts";
import { printing, writingTo } from "./listeners.ts";
import {
  headerOf,
  runsOf,
  startOf,
  toAll,
  type Entry,
  type Listener,
  type LogEvent,
  type Mode,
} from "./log.ts";
import { reportOf } from "./report.ts";
import { problemsOf } from "./verdict.ts";

export { parseCliArgs, USAGE, type CliOptions } from "./args.ts";
export { printing, writingTo } from "./listeners.ts";
export {
  runsOf,
  type Entry,
  type Listener,
  type Mode,
  type RunRecord,
} from "./log.ts";
export { reportOf, type ReportedRun } from "./report.ts";
export { verdictOf, type Verdict } from "./verdict.ts";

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

type PerformOptions = Readonly<{
  materialise: boolean;
  replay: boolean;
  outDir: string;
  pauseMs: number;
  report?: string;
}>;

type Pass = Readonly<{
  mode: Mode;
  /** Resolves with why it is complete. */
  perform(emit: Emit): Promise<string>;
}>;

function savedAt(artifactPath: string): Materialisation {
  if (!existsSync(artifactPath))
    throw new Error(
      `Materialisation artifact not found: ${artifactPath}. Run with --materialise first (or --materialise --replay).`,
    );
  return JSON.parse(readFileSync(artifactPath, "utf8")) as Materialisation;
}

/** How `run` is performed: one pass after the other, as long as each completes. */
function passesOf(
  run: Run,
  { materialise, replay, outDir, pauseMs }: PerformOptions,
): readonly Pass[] {
  const artifactPath = resolve(outDir, artifactFileName(run));
  const live: Pass = {
    mode: "live",
    perform: (emit) =>
      run.execute(emit, pauseMs > 0 ? () => pause(pauseMs) : undefined),
  };
  const materialised: Pass = {
    mode: "materialise",
    async perform(emit) {
      writeJson(artifactPath, await run.materialise(emit));
      return `Materialised ${artifactPath}`;
    },
  };
  const replayed: Pass = {
    mode: "replay",
    async perform(emit) {
      await run.verify(savedAt(artifactPath), emit);
      return "Replayed";
    },
  };
  return materialise || replay
    ? [...(materialise ? [materialised] : []), ...(replay ? [replayed] : [])]
    : [live];
}

/**
 * Performs every run and tells `listeners` all of it. Then rejects if any run could not be completed, or a check has a
 * finding or never ran. A listener that fails changes no run, but it is a reason to reject as well.
 */
export async function performRuns(
  runs: readonly Run[],
  options: PerformOptions,
  listeners: readonly Listener[] = [printing(console.log)],
  now: () => Date = () => new Date(),
): Promise<void> {
  const entries: Entry[] = [];
  const lost: string[] = [];
  const tell = toAll([(entry) => entries.push(entry), ...listeners], (error) =>
    lost.push(messageOf(error)),
  );
  const at = () => now().toISOString();

  tell({ at: at(), kind: "log-started", version: 1 });
  for (const [index, run] of runs.entries()) {
    const say = (event: LogEvent) => tell({ at: at(), run: index, ...event });
    for (const { mode, perform } of passesOf(run, options)) {
      say(startOf(mode, run));
      try {
        say({ kind: "run-completed", reason: await perform(say) });
      } catch (error) {
        say({ kind: "run-failed", reason: messageOf(error) });
        break;
      }
    }
  }
  tell({ at: at(), kind: "log-finished" });

  const records = runsOf(entries);
  if (options.report) writeJson(options.report, reportOf(records));
  const problems = records.flatMap(problemsOf);
  const failures = [
    ...(problems.length
      ? [
          `\n${problems.length} of ${runs.length} runs failed:\n${problems.map((problem) => `  ${problem}`).join("\n")}`,
        ]
      : []),
    ...lost.map((reason) => `\nA listener failed and heard no more: ${reason}`),
  ];
  if (failures.length) throw new Error(failures.join("\n"));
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
      for (const run of runs) console.log(headerOf(run));
      return;
    }

    const isHeaded = process.env.HEADLESS === "false";
    await performRuns(
      runs,
      {
        materialise: options.materialise,
        replay: options.replay,
        outDir: resolve(cwd, options.outDir),
        ...(options.report !== undefined && {
          report: resolve(cwd, options.report),
        }),
        pauseMs: options.pauseMs ?? (isHeaded ? 700 : 0),
      },
      [
        printing(console.log),
        ...(options.log !== undefined
          ? [writingTo(resolve(cwd, options.log))]
          : []),
      ],
    );
  } finally {
    stopServer?.();
    if (previousHeadless === undefined) delete process.env.HEADLESS;
    else process.env.HEADLESS = previousHeadless;
    if (previousBaseUrl === undefined) delete process.env.BASE_URL;
    else process.env.BASE_URL = previousBaseUrl;
  }
}
