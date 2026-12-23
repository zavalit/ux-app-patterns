import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { Run } from "@ux-app-patterns/host";
import {
  artifactFileName,
  filterRuns,
  parseCliArgs,
  runCli,
} from "../src/index.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

test("parseCliArgs parses suite path, modes, filters, and options", () => {
  const parsed = parseCliArgs([
    "apps/file-manager/mesh.yaml",
    "--materialise",
    "--replay",
    "--headed",
    "--pause",
    "250",
    "--out",
    "tmp/mats",
    "--base-url",
    "http://localhost:4321/",
    "--serve",
    "apps/file-manager/dist",
    "--test",
    "moved-file",
    "--test",
    "searched-file",
    "--journey",
    "move",
    "--executor",
    "web-keyboard",
    "--input-mode",
    "keyboard",
    "--case",
    "cancel-create",
    "--plugins",
    "./custom-plugins.ts",
  ]);

  assert.deepEqual(parsed, {
    suite: "apps/file-manager/mesh.yaml",
    help: false,
    list: false,
    materialise: true,
    replay: true,
    headed: true,
    pauseMs: 250,
    outDir: "tmp/mats",
    baseUrl: "http://localhost:4321/",
    serveDir: "apps/file-manager/dist",
    tests: ["moved-file", "searched-file"],
    journeys: ["move"],
    executors: ["web-keyboard"],
    inputModes: ["keyboard"],
    cases: ["cancel-create"],
    plugins: ["./custom-plugins.ts"],
  });
});

test("parseCliArgs rejects missing suite, unknown flags, and invalid pause", () => {
  assert.throws(() => parseCliArgs([]), /Missing path to a suite file/);
  assert.throws(
    () => parseCliArgs(["a.yaml", "b.yaml"]),
    /Expected one suite file/,
  );
  assert.throws(
    () => parseCliArgs(["a.yaml", "--verify"]),
    /Unknown option '--verify'/,
  );
  assert.throws(
    () => parseCliArgs(["a.yaml", "--pause=-1"]),
    /Invalid --pause value/,
  );
  assert.equal(parseCliArgs(["--help"]).help, true);
});

test("artifactFileName formats deterministic filenames with optional caseId", () => {
  assert.equal(
    artifactFileName({
      test: "moved-file",
      journey: "move",
      inputMode: "keyboard",
    }),
    "moved-file--move--keyboard.json",
  );
  assert.equal(
    artifactFileName({
      test: "focus-returns",
      journey: "drive",
      inputMode: "keyboard",
      caseId: "urn:ex:invoke-create -> urn:ex:cancel-create",
    }),
    "focus-returns--drive--keyboard--urn_ex_invoke-create_-_urn_ex_cancel-create.json",
  );
});

test("filterRuns filters by test, journey, executor, inputMode, and caseId", () => {
  const stub = (
    fields: Pick<Run, "test" | "journey" | "executor" | "inputMode" | "caseId">,
  ): Run => ({
    ...fields,
    execute: () => Promise.resolve("ok"),
    materialise: () => Promise.reject(new Error("unused")),
    verify: () => Promise.reject(new Error("unused")),
  });

  const runs = [
    stub({
      test: "searched-file",
      journey: "search",
      executor: "web-default",
      inputMode: "default",
    }),
    stub({
      test: "searched-file-keyboard",
      journey: "search",
      executor: "web-keyboard",
      inputMode: "keyboard",
      caseId: "case:alpha",
    }),
  ];

  assert.equal(
    filterRuns(runs, {
      tests: [],
      journeys: ["search"],
      executors: [],
      inputModes: ["keyboard"],
      cases: ["alpha"],
    }).length,
    1,
  );
});

test("runCli --list loads apps/file-manager/mesh.yaml without launching a browser", async () => {
  const lines: string[] = [];
  const originalLog = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  try {
    await runCli(
      ["apps/file-manager/mesh.yaml", "--list", "--input-mode", "keyboard"],
      repoRoot,
    );
  } finally {
    console.log = originalLog;
  }

  assert.equal(lines.length, 4);
  assert.ok(lines.every((line) => line.includes("keyboard")));
});

test("runCli --replay fails with a clear message when artifacts do not exist", async () => {
  await assert.rejects(
    () =>
      runCli(
        [
          "apps/file-manager/mesh.yaml",
          "--replay",
          "--test",
          "unselected-file",
          "--out",
          "/tmp/mesh-cli-missing-artifacts",
        ],
        repoRoot,
      ),
    /Materialisation artifact not found:.*Run with --materialise first/,
  );
});
