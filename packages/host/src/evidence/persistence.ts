// Stateless, contract-agnostic persistence and generic scope aggregation boundary.
// Uses Ajv with the generated manifest JSON Schema; knows nothing about journeys or outcomes.
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve as resolvePath,
  sep,
} from "node:path";
import { Ajv } from "ajv";
import type {
  ArtifactRef,
  DataContractId,
  DataProducer,
} from "@ux-app-patterns/execution-model";
import type { ExecutionScopeId } from "../suite.ts";
import {
  addEvidence,
  assertManifestInvariants,
  assertPortableRelativePath,
  EVIDENCE_MANIFEST_CONTRACT,
  transitionScope,
  type EvidenceCollection,
  type EvidenceReference,
} from "./collection.ts";
import manifestSchema from "./schemas/manifest.schema.json" with { type: "json" };

const ajv = new Ajv({ allErrors: true });
const validateManifest = ajv.compile<EvidenceCollection>(manifestSchema);

export const hostProducer: DataProducer = (() => {
  const raw = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { name?: unknown; version?: unknown };
  const name =
    typeof raw.name === "string" && raw.name.trim()
      ? raw.name
      : "@ux-app-patterns/host";
  const version =
    typeof raw.version === "string" && raw.version.trim()
      ? raw.version
      : undefined;
  return Object.freeze({
    name,
    ...(version !== undefined && { version }),
  });
})();

const errorMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

function writeAtomicJson(filePath: string, value: unknown): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tempPath = resolvePath(
    dir,
    `.${basename(filePath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`,
  );
  try {
    writeFileSync(tempPath, JSON.stringify(value, null, 2) + "\n", "utf8");
    renameSync(tempPath, filePath);
  } catch (cause) {
    try {
      unlinkSync(tempPath);
    } catch (cleanupError) {
      void cleanupError;
    }
    throw cause;
  }
}

export function relativizeEvidencePath(
  rootDir: string,
  scopeDir: string,
  artifactPath: string,
): string {
  const resolvedRoot = resolvePath(rootDir);
  const resolvedArtifact = isAbsolute(artifactPath)
    ? resolvePath(artifactPath)
    : resolvePath(scopeDir, artifactPath);
  const rel = relative(resolvedRoot, resolvedArtifact);
  if (!rel || rel.startsWith("..") || isAbsolute(rel))
    throw new Error(
      `Artifact path ${artifactPath} escapes suite execution root ${resolvedRoot}`,
    );
  const posix = sep === "/" ? rel : rel.split(sep).join("/");
  return assertPortableRelativePath(posix, "artifact path");
}

export function resolveEvidencePath(
  rootDir: string,
  portablePath: string,
): string {
  const valid = assertPortableRelativePath(portablePath, "evidence path");
  const resolvedRoot = resolvePath(rootDir);
  const resolvedTarget = resolvePath(resolvedRoot, ...valid.split("/"));
  const rootPrefix = resolvedRoot.endsWith(sep)
    ? resolvedRoot
    : `${resolvedRoot}${sep}`;
  if (!resolvedTarget.startsWith(rootPrefix))
    throw new Error(
      `Evidence path ${portablePath} escapes suite execution root ${resolvedRoot}`,
    );
  return resolvedTarget;
}

export function writeManifest(
  manifestPath: string,
  collection: EvidenceCollection,
): void {
  writeAtomicJson(manifestPath, collection);
}

/** Atomically writes one structured data product and returns its contract-aware ArtifactRef. */
export function writeEvidenceJson(
  rootDir: string,
  scopeDir: string,
  fileName: string,
  data: unknown,
  contract: DataContractId,
  producer?: DataProducer,
): ArtifactRef {
  const filePath = resolvePath(scopeDir, fileName);
  // Validate containment inside rootDir before writing.
  relativizeEvidencePath(rootDir, scopeDir, filePath);
  writeAtomicJson(filePath, data);
  return {
    path: filePath,
    contract,
    mediaType: "application/json",
    ...(producer !== undefined && { producer }),
  };
}

export type ScopeAggregationResult = Readonly<{
  collection: EvidenceCollection;
  errors: readonly string[];
}>;

/**
 * Contract-agnostic aggregation of a scope's produced ArtifactRefs into an immutable
 * EvidenceCollection, persisted atomically to manifest.json.
 */
export function recordScopeArtifacts(
  collection: EvidenceCollection,
  rootDir: string,
  manifestPath: string,
  scopeId: ExecutionScopeId,
  scopeDir: string,
  artifacts: readonly ArtifactRef[],
  priorErrors: readonly string[] = [],
): ScopeAggregationResult {
  let next = collection;
  const errors = [...priorErrors];

  for (const artifact of artifacts) {
    try {
      const portablePath = relativizeEvidencePath(
        rootDir,
        scopeDir,
        artifact.path,
      );
      next = addEvidence(next, {
        scope: scopeId,
        path: portablePath,
        contract: artifact.contract,
        ...(artifact.mediaType !== undefined && {
          mediaType: artifact.mediaType,
        }),
        ...(artifact.producer !== undefined && {
          producer: artifact.producer,
        }),
        availability: "complete",
      });
    } catch (cause) {
      errors.push(
        `artifact registration (${scopeId}, ${artifact.path}): ${errorMessage(cause)}`,
      );
    }
  }

  next = transitionScope(
    next,
    scopeId,
    errors.length ? "interrupted" : "complete",
  );
  try {
    writeManifest(manifestPath, next);
  } catch (cause) {
    errors.push(`manifest write (${scopeId}): ${errorMessage(cause)}`);
  }
  return { collection: next, errors };
}

export function decodeManifest(raw: unknown): EvidenceCollection {
  if (!validateManifest(raw))
    throw new Error(
      `Invalid ${EVIDENCE_MANIFEST_CONTRACT}: ${ajv.errorsText(validateManifest.errors)}`,
    );
  return assertManifestInvariants(raw);
}

export type LoadedEvidenceCollection = Readonly<{
  rootDir: string;
  manifestPath: string;
  collection: EvidenceCollection;
}>;

export function readEvidenceCollection(
  manifestOrDirPath: string,
): LoadedEvidenceCollection {
  const resolved = resolvePath(manifestOrDirPath);
  const manifestPath = statSync(resolved).isDirectory()
    ? resolvePath(resolved, "manifest.json")
    : resolved;
  const rootDir = dirname(manifestPath);
  const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  return { rootDir, manifestPath, collection: decodeManifest(parsed) };
}

export function readEvidenceJson(
  rootDir: string,
  entry: EvidenceReference,
): unknown {
  const filePath = resolveEvidencePath(rootDir, entry.path);
  return JSON.parse(readFileSync(filePath, "utf8")) as unknown;
}
