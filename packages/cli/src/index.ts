import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Materialisation } from "@ux-app-patterns/execution-model";
import { loadSuite, type Registry, type Run } from "@ux-app-patterns/host";
import { registry as workspaceRegistry } from "../../host/fixtures/registry.ts";
import { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

export { parseCliArgs, USAGE, type CliOptions } from "./args.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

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
  if (!pluginPaths.length) return workspaceRegistry;
  const merged: Record<string, Registry[string]> = { ...workspaceRegistry };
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
  const sirvBin = resolve(repoRoot, "node_modules/.bin/sirv");
  const server: ChildProcess = spawn(sirvBin, [serveDir, "--port", "4520"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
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

    const outDir = resolve(cwd, options.outDir);
    if (options.materialise) mkdirSync(outDir, { recursive: true });

    const isHeaded = process.env.HEADLESS === "false";
    const pauseMs = options.pauseMs ?? (isHeaded ? 700 : 0);
    const liveMode = !options.materialise && !options.replay;

    for (const run of runs) {
      console.log(`\n── ${formatRunHeader(run)}`);
      if (liveMode) {
        const reason = await run.execute(async (step) => {
          console.log(step.trace());
          if (step.checks?.length) {
            for (const check of step.checks) {
              console.log(
                `   check ${check.checkId} (${check.kind}): ${check.status}${check.message ? ` — ${check.message}` : ""}`,
              );
            }
          }
          if (pauseMs > 0) await pause(pauseMs);
        });
        console.log(`✓ ${reason}`);
        continue;
      }

      const artifactPath = resolve(outDir, artifactFileName(run));
      if (options.materialise) {
        const materialisation = await run.materialise((step) => {
          console.log(step.trace());
        });
        writeFileSync(
          artifactPath,
          JSON.stringify(materialisation, null, 2) + "\n",
        );
        console.log(`Materialised ${artifactPath}`);
      }

      if (options.replay) {
        if (!existsSync(artifactPath)) {
          throw new Error(
            `Materialisation artifact not found: ${artifactPath}. Run with --materialise first (or --materialise --replay).`,
          );
        }
        const materialisation = JSON.parse(
          readFileSync(artifactPath, "utf8"),
        ) as Materialisation;
        const result = await run.verify(materialisation);
        console.log("Replay completed", result);
      }
    }
  } finally {
    stopServer?.();
    if (previousHeadless === undefined) delete process.env.HEADLESS;
    else process.env.HEADLESS = previousHeadless;
    if (previousBaseUrl === undefined) delete process.env.BASE_URL;
    else process.env.BASE_URL = previousBaseUrl;
  }
}
