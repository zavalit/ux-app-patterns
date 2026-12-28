import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";
import { createGenerator } from "ts-json-schema-generator";

const root = fileURLToPath(new URL("../", import.meta.url));
const checkOnly = process.argv.includes("--check");

const targets = [
  {
    source: "packages/host/src/evidence/collection.ts",
    type: "EvidenceCollection",
    id: "mesh/evidence-manifest/v1",
    output: "packages/host/src/evidence/schemas/manifest.schema.json",
  },
  {
    source: "packages/host/src/evidence/outcomes.ts",
    type: "PersistedLiveExecutionOutcome",
    id: "mesh/execution-outcome/v1",
    output: "packages/host/src/evidence/schemas/execution-outcome.schema.json",
  },
  {
    source: "packages/host/src/evidence/outcomes.ts",
    type: "PersistedMaterialiseOutcome",
    id: "mesh/materialise-outcome/v1",
    output:
      "packages/host/src/evidence/schemas/materialise-outcome.schema.json",
  },
  {
    source: "packages/host/src/evidence/outcomes.ts",
    type: "PersistedReplayOutcome",
    id: "mesh/replay-outcome/v1",
    output: "packages/host/src/evidence/schemas/replay-outcome.schema.json",
  },
];

for (const target of targets) {
  const generator = createGenerator({
    path: resolve(root, target.source),
    tsconfig: resolve(root, "packages/host/tsconfig.json"),
    type: target.type,
    skipTypeCheck: true,
    additionalProperties: false,
  });
  const schema = {
    $id: target.id,
    ...generator.createSchema(target.type),
  };
  const outputPath = resolve(root, target.output);
  const prettierConfig = (await prettier.resolveConfig(outputPath)) ?? {};
  const serialized = await prettier.format(JSON.stringify(schema), {
    ...prettierConfig,
    filepath: outputPath,
  });

  if (checkOnly) {
    const existing = readFileSync(outputPath, "utf8");
    if (existing !== serialized) {
      throw new Error(
        `Generated schema ${target.output} is out of date. Run: pnpm schemas:generate`,
      );
    }
  } else {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, serialized, "utf8");
    console.log(`Generated ${target.output}`);
  }
}
