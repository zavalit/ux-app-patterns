// A trace that nothing recorded, published like a real one: complete, with its format next to it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DATA_FORMAT_CONTRACT,
  FORMAT_METADATA_SUFFIX,
} from "@ux-app-patterns/execution-model";

export function writeStubTrace(scopeDir: string): string {
  mkdirSync(scopeDir, { recursive: true });
  const file = join(scopeDir, "playwright-trace.zip");
  writeFileSync(file, "stub-trace");
  writeFileSync(
    `${file}${FORMAT_METADATA_SUFFIX}`,
    JSON.stringify({
      contract: DATA_FORMAT_CONTRACT,
      version: 1,
      format: "playwright/trace",
    }),
  );
  return file;
}
