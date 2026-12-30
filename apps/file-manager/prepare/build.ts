// Builds the app with its own build script, and publishes which source was built.
// The build stays in `dist`, so there is nothing to release.
import { exec } from "node:child_process";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  finite,
  type PreparationComponent,
} from "@ux-app-patterns/execution-model";
import { refuseUnknown } from "./validate.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

/** Runs one command of this app and returns what it printed. */
async function run(command: string): Promise<string> {
  const { stdout } = await promisify(exec)(command, { cwd: root });
  return stdout.trim();
}

const sourceSchema = {
  $id: "file-manager/source/v1",
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  properties: {
    contract: { const: "file-manager/source/v1" },
    revision: {
      type: "string",
      minLength: 1,
      description: "The Git commit that was checked out.",
    },
    modified: {
      type: "boolean",
      description: "Whether the working tree differed from that commit.",
    },
  },
  required: ["contract", "revision", "modified"],
  additionalProperties: false,
};

const sourceOf = async () => ({
  contract: sourceSchema.$id,
  revision: await run("git rev-parse HEAD"),
  modified: (await run("git status --porcelain")) !== "",
});

/** Writes a temporary sibling first, so that the file only ever appears complete. */
async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2) + "\n");
  await rename(`${path}.tmp`, path);
}

export default {
  role: "preparation",
  create({ options }) {
    refuseUnknown("build option", options);
    return finite(async ({ inputs, artifacts }) => {
      refuseUnknown("build input", inputs);
      const source = join(artifacts.path, "source.json");
      await writeJson(source, await sourceOf());
      await writeJson(`${source}.schema.json`, sourceSchema);
      await run("pnpm build");
      return { directory: join(root, "dist") };
    });
  },
} satisfies PreparationComponent<{ directory: string }>;
