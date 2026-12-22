// Shows every demonstration in a visible browser and prints its trace as it happens.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { Materialisation } from "@ux-app-patterns/execution-model";
import { traceOf } from "@ux-app-patterns/model-ujg";
import { loadSuite } from "../src/index.ts";
import { registry } from "../fixtures/registry.ts";

process.env.HEADLESS ??= "false";
const pauseMs = process.env.HEADLESS === "false" ? 700 : 0;
const pathOf = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const mode = process.argv[2];
if (mode !== undefined && mode !== "--materialise" && mode !== "--verify")
  throw new Error("Expected --materialise or --verify");
const directory = resolve(
  pathOf("../../../"),
  process.argv[3] ?? ".materialisations",
);
if (mode === "--materialise") mkdirSync(directory, { recursive: true });

const server = spawn(
  pathOf("../../../node_modules/.bin/sirv"),
  [pathOf("../../../apps/file-manager/dist"), "--port", "4520"],
  { stdio: ["ignore", "pipe", "inherit"] },
);
try {
  // The server takes another port when this one is in use, so its own word counts.
  for await (const output of server.stdout.iterator({
    destroyOnReturn: false,
  })) {
    const [address] = /http:\/\/localhost:\d+/.exec(String(output)) ?? [];
    if (!address) continue;
    process.env.BASE_URL = address;
    break;
  }
  // The intentionally indistinguishable tiles are a live-only example, not a portable target.
  for (const file of mode
    ? ["../../../mesh.yaml"]
    : ["../../../mesh.yaml", "../fixtures/tiles/mesh.yaml"])
    for (const run of loadSuite(pathOf(file), registry)) {
      const { test, inputMode, journey } = run;
      console.log(`\n── ${test} (${inputMode})`);
      if (mode === undefined) {
        const reason = await run.execute(async (step) => {
          console.log(traceOf(step));
          // For the person who watches. Realization has finished by now and depends on no delay.
          await pause(pauseMs);
        });
        console.log(`✓ ${reason}`);
      } else {
        const file = resolve(
          directory,
          `${test}--${journey}--${inputMode}.json`,
        );
        if (mode === "--materialise") {
          const materialisation = await run.materialise((step) =>
            console.log(traceOf(step)),
          );
          writeFileSync(file, JSON.stringify(materialisation, null, 2) + "\n");
          console.log(`Saved ${file}`);
        }
        const result = await run.verify(
          JSON.parse(readFileSync(file, "utf8")) as Materialisation,
        );
        console.log("Fresh execution completed", result);
      }
    }
} finally {
  server.kill();
}
