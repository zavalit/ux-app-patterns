import { parseArgs } from "node:util";

export type CliOptions = Readonly<{
  suite?: string;
  help: boolean;
  list: boolean;
  materialise: boolean;
  replay: boolean;
  headed: boolean;
  pauseMs?: number;
  outDir: string;
  report?: string;
  log?: string;
  baseUrl?: string;
  serveDir?: string;
  tests: readonly string[];
  journeys: readonly string[];
  executors: readonly string[];
  inputModes: readonly string[];
  cases: readonly string[];
  plugins: readonly string[];
}>;

export const USAGE = `Usage: mesh <suite.yaml> [options]

Modes:
  (default)               Execute the suite live
  --materialise           Discover and save Materialisation JSON artifacts
  --replay                Replay saved Materialisation JSON artifacts in a fresh session
                          (combine --materialise --replay to generate and replay immediately)
  --list                  List resolved runs without opening a browser

Filters:
  --test <name>           Filter by test name (repeatable)
  --journey <id>          Filter by journey id (repeatable)
  --executor <name>       Filter by executor name (repeatable)
  --input-mode <mode>     Filter by inputMode (default, keyboard, touch; repeatable)
  --case <text>           Filter by caseId substring (repeatable)

Options:
  --headed                Run browser visibly (sets HEADLESS=false)
  --pause <ms>            Pause between live steps in ms (default: 700 with --headed, 0 headless)
  --out <dir>             Directory for Materialisation artifacts (default: .materialisations)
  --report <file>         Save the path, the failed canonical routes and the findings of every run as JSON
  --log <file>            Save every event of every run as a line of JSON, as soon as it happens
  --base-url <url>        Override BASE_URL for suite interpolation
  --serve <dir>           Serve a static build directory locally and set BASE_URL
  --plugins <module>      Module exporting the Registry of components the suite names (repeatable)
  -h, --help              Show this help message`;

export function parseCliArgs(argv: readonly string[]): CliOptions {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: "boolean", short: "h", default: false },
      list: { type: "boolean", default: false },
      materialise: { type: "boolean", default: false },
      replay: { type: "boolean", default: false },
      headed: { type: "boolean", default: false },
      pause: { type: "string" },
      out: { type: "string", default: ".materialisations" },
      report: { type: "string" },
      log: { type: "string" },
      "base-url": { type: "string" },
      serve: { type: "string" },
      test: { type: "string", multiple: true, default: [] },
      journey: { type: "string", multiple: true, default: [] },
      executor: { type: "string", multiple: true, default: [] },
      "input-mode": { type: "string", multiple: true, default: [] },
      case: { type: "string", multiple: true, default: [] },
      plugins: { type: "string", multiple: true, default: [] },
    },
  });

  if (values.help) {
    return {
      help: true,
      list: false,
      materialise: false,
      replay: false,
      headed: false,
      outDir: values.out,
      tests: [],
      journeys: [],
      executors: [],
      inputModes: [],
      cases: [],
      plugins: [],
    };
  }

  if (positionals.length !== 1) {
    throw new Error(
      positionals.length === 0
        ? "Missing path to a suite file (e.g. path/to/mesh.yaml)"
        : `Expected one suite file, got: ${positionals.join(", ")}`,
    );
  }

  let pauseMs: number | undefined;
  if (values.pause !== undefined) {
    pauseMs = Number(values.pause);
    if (!Number.isFinite(pauseMs) || pauseMs < 0)
      throw new Error(`Invalid --pause value: ${values.pause}`);
  }

  return {
    suite: positionals[0]!,
    help: false,
    list: values.list,
    materialise: values.materialise,
    replay: values.replay,
    headed: values.headed,
    ...(pauseMs !== undefined && { pauseMs }),
    outDir: values.out,
    ...(values.report !== undefined && { report: values.report }),
    ...(values.log !== undefined && { log: values.log }),
    ...(values["base-url"] !== undefined && { baseUrl: values["base-url"] }),
    ...(values.serve !== undefined && { serveDir: values.serve }),
    tests: values.test,
    journeys: values.journey,
    executors: values.executor,
    inputModes: values["input-mode"],
    cases: values.case,
    plugins: values.plugins,
  };
}
