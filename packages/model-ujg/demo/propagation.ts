// Shows every demonstration in a visible browser and prints its trace as it happens.
import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { loadSuite, traceOf } from "../src/index.ts";
import { registry } from "../fixtures/registry.ts";

process.env.HEADLESS ??= "false";
const pauseMs = process.env.HEADLESS === "false" ? 700 : 0;
const pathOf = (path: string) => fileURLToPath(new URL(path, import.meta.url));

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
  for (const file of ["../../../mesh.yaml", "../fixtures/tiles/mesh.yaml"])
    for (const { test, inputMode, execute } of loadSuite(
      pathOf(file),
      registry,
    )) {
      console.log(`\n── ${test} (${inputMode})`);
      const reason = await execute(async (step) => {
        console.log(traceOf(step));
        // For the person who watches. Realization has finished by now and depends on no delay.
        await pause(pauseMs);
      });
      console.log(`✓ ${reason}`);
    }
} finally {
  server.kill();
}
