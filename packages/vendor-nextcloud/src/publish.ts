import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ArtifactDirectory } from "@ux-app-patterns/execution-model";

/** Writes a temporary sibling first, so that the file only ever appears complete. */
async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2) + "\n");
  await rename(`${path}.tmp`, path);
}

/** Publishes `data` with its schema next to it. The schema's `$id` is the contract that the data states. */
export async function publish(
  artifacts: ArtifactDirectory,
  fileName: string,
  schema: Readonly<{ $id: string }>,
  data: Readonly<Record<string, unknown>>,
): Promise<void> {
  const path = join(artifacts.path, fileName);
  await writeJson(path, { contract: schema.$id, ...data });
  await writeJson(`${path}.schema.json`, schema);
}
