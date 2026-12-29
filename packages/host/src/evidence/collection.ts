// Read side of the evidence convention: derives what an execution published from its directory.
// No part of an execution depends on it.
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, resolve as resolvePath } from "node:path";
import type { ArtifactRef } from "@ux-app-patterns/execution-model";
import { errorMessage } from "../errors.ts";
import {
  dataFormatContract,
  EXECUTION_FILE,
  executionContract,
  FORMAT_METADATA_SUFFIX,
  SCHEMA_METADATA_SUFFIX,
  SCOPE_FILE,
  scopeContract,
  type ExecutionRecord,
  type ScopeRecord,
} from "./contracts.ts";

/** A file that must not be taken for evidence: its data or its metadata is missing or unusable. */
export type UnpublishedFile = Readonly<{ path: string; reason: string }>;

export type CollectedScope = ScopeRecord &
  Readonly<{
    products: readonly ArtifactRef[];
    unpublished: readonly UnpublishedFile[];
  }>;

export type EvidenceCollection = Readonly<{
  execution: ExecutionRecord;
  scopes: readonly CollectedScope[];
}>;

export const readJson = (filePath: string): unknown =>
  JSON.parse(readFileSync(filePath, "utf8"));

function readSchema(filePath: string): Omit<ArtifactRef, "path"> {
  const schema = readJson(filePath);
  if (
    typeof schema !== "object" ||
    schema === null ||
    !("$id" in schema) ||
    typeof schema.$id !== "string" ||
    !schema.$id
  )
    throw new Error("schema has no $id");
  return { contract: schema.$id, mediaType: "application/json" };
}

function readFormat(filePath: string): Omit<ArtifactRef, "path"> {
  const { format, mediaType, producer } = dataFormatContract.decode(
    readJson(filePath),
  );
  return {
    contract: format,
    ...(mediaType !== undefined && { mediaType }),
    ...(producer !== undefined && { producer }),
  };
}

const metadataReaders = [
  { suffix: SCHEMA_METADATA_SUFFIX, read: readSchema },
  { suffix: FORMAT_METADATA_SUFFIX, read: readFormat },
] as const;

/** The data file a metadata file describes, or the file itself when it is not metadata. */
const dataFileOf = (name: string): string => {
  const reader = metadataReaders.find(({ suffix }) => name.endsWith(suffix));
  return reader ? name.slice(0, -reader.suffix.length) : name;
};

function readProduct(
  directory: string,
  files: ReadonlySet<string>,
  name: string,
): ArtifactRef | UnpublishedFile {
  const path = resolvePath(directory, name);
  const [reader, ambiguous] = metadataReaders.filter(({ suffix }) =>
    files.has(`${name}${suffix}`),
  );
  if (!files.has(name)) return { path, reason: "metadata without data" };
  if (!reader) return { path, reason: "no metadata" };
  if (ambiguous) return { path, reason: "more than one metadata file" };
  try {
    return { path, ...reader.read(`${path}${reader.suffix}`) };
  } catch (cause) {
    return { path, reason: `unusable metadata: ${errorMessage(cause)}` };
  }
}

function readScope(
  directory: string,
  { suiteExecution }: ExecutionRecord,
): CollectedScope {
  const record = scopeContract.decode(
    readJson(resolvePath(directory, SCOPE_FILE)),
  );
  if (record.suiteExecution !== suiteExecution)
    throw new Error(
      `Scope ${record.id} belongs to execution ${record.suiteExecution}, not ${suiteExecution}`,
    );
  const files = new Set(
    readdirSync(directory, { withFileTypes: true })
      .filter((item) => item.isFile() && item.name !== SCOPE_FILE)
      .map(({ name }) => name),
  );
  const found = [...new Set([...files].map(dataFileOf))]
    .sort()
    .map((name) => readProduct(directory, files, name));
  return {
    ...record,
    products: found.filter((item) => "contract" in item),
    unpublished: found.filter((item) => "reason" in item),
  };
}

/** Discovers every scope below `executionDir`: a scope is a directory holding a scope record. */
export function readEvidenceCollection(
  executionDir: string,
): EvidenceCollection {
  const execution = executionContract.decode(
    readJson(resolvePath(executionDir, EXECUTION_FILE)),
  );
  return {
    execution,
    scopes: readdirSync(executionDir, { recursive: true, encoding: "utf8" })
      .filter((path) => basename(path) === SCOPE_FILE)
      .sort()
      .map((path) =>
        readScope(resolvePath(executionDir, dirname(path)), execution),
      ),
  };
}
