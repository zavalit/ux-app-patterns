// Effectful persistence boundary for EvidenceCollection manifests and structured outcomes.
// Guarantees atomic JSON writes, portable root-relative paths, and resilience to later failures.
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
import type {
  ArtifactRef,
  DataProducer,
} from "@ux-app-patterns/execution-model";
import type {
  ExecutionScope,
  ExecutionScopeId,
  LoadedSuite,
} from "../suite.ts";
import {
  assertPortableRelativePath,
  createCollection,
  decodeManifest,
  registerEvidence,
  setCollectionAvailability,
  setScopeAvailability,
  type EvidenceCollection,
  type EvidenceReference,
} from "./collection.ts";
import { decodePersistedOutcome, type PersistedOutcome } from "./contracts.ts";

const hostProducer: DataProducer = (() => {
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

export function toPortableEvidencePath(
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

export type PersistenceResult =
  Readonly<{ ok: true }> | Readonly<{ ok: false; error: string }>;

export type EvidenceStore = Readonly<{
  readonly rootDir: string;
  readonly manifestPath: string;
  snapshot(): EvidenceCollection;
  readonly persistenceErrors: readonly string[];
  beginScope(scope: ExecutionScope): PersistenceResult;
  recordArtifacts(
    scope: ExecutionScope,
    artifacts: readonly ArtifactRef[],
  ): PersistenceResult;
  persistOutcome(
    scope: ExecutionScope,
    outcome: PersistedOutcome,
  ): PersistenceResult;
  completeScope(scope: ExecutionScope): PersistenceResult;
  skipScope(scope: ExecutionScope): PersistenceResult;
  interruptScope(scope: ExecutionScope): PersistenceResult;
  finalize(): PersistenceResult;
}>;

export function openEvidenceStore(
  suite: Pick<LoadedSuite, "executionId" | "rootDir" | "manifestPath">,
  plannedScopes: readonly ExecutionScopeId[] = [],
): EvidenceStore {
  const rootDir = resolvePath(suite.rootDir);
  const manifestPath = resolvePath(suite.manifestPath);
  let collection = createCollection(suite.executionId, plannedScopes);
  const persistenceErrors: string[] = [];

  const flush = (): PersistenceResult => {
    try {
      writeAtomicJson(manifestPath, collection);
      return { ok: true };
    } catch (cause) {
      const error = `manifest flush (${manifestPath}): ${errorMessage(cause)}`;
      persistenceErrors.push(error);
      return { ok: false, error };
    }
  };

  flush();

  return {
    rootDir,
    manifestPath,
    snapshot: () => collection,
    get persistenceErrors() {
      return [...persistenceErrors];
    },
    beginScope(scope) {
      collection = setScopeAvailability(collection, scope.id, "in-progress");
      return flush();
    },
    recordArtifacts(scope, artifacts) {
      const errors: string[] = [];
      let changed = false;
      for (const artifact of artifacts) {
        try {
          const portablePath = toPortableEvidencePath(
            rootDir,
            scope.directory.path,
            artifact.path,
          );
          collection = registerEvidence(collection, {
            scope: scope.id,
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
          changed = true;
        } catch (cause) {
          const message = `artifact registration (${scope.id}, ${artifact.path}): ${errorMessage(cause)}`;
          persistenceErrors.push(message);
          errors.push(message);
        }
      }
      const flushed = changed ? flush() : { ok: true as const };
      if (!flushed.ok) errors.push(flushed.error);
      return errors.length
        ? { ok: false, error: errors.join("; ") }
        : { ok: true };
    },
    persistOutcome(scope, outcome) {
      const outcomePath = resolvePath(scope.directory.path, "outcome.json");
      try {
        writeAtomicJson(outcomePath, outcome);
        const portablePath = toPortableEvidencePath(
          rootDir,
          scope.directory.path,
          outcomePath,
        );
        collection = registerEvidence(collection, {
          scope: scope.id,
          path: portablePath,
          contract: outcome.contract,
          mediaType: "application/json",
          producer: hostProducer,
          availability: "complete",
        });
        return flush();
      } catch (cause) {
        const error = `outcome persistence (${scope.id}): ${errorMessage(cause)}`;
        persistenceErrors.push(error);
        collection = setScopeAvailability(collection, scope.id, "interrupted");
        flush();
        return { ok: false, error };
      }
    },
    completeScope(scope) {
      collection = setScopeAvailability(collection, scope.id, "complete");
      return flush();
    },
    skipScope(scope) {
      collection = setScopeAvailability(collection, scope.id, "skipped");
      return flush();
    },
    interruptScope(scope) {
      collection = setScopeAvailability(collection, scope.id, "interrupted");
      return flush();
    },
    finalize() {
      const allAccountedFor =
        persistenceErrors.length === 0 &&
        collection.scopes.every(
          (scope) =>
            scope.availability === "complete" ||
            scope.availability === "skipped",
        );
      collection = setCollectionAvailability(
        collection,
        allAccountedFor ? "complete" : "interrupted",
      );
      return flush();
    },
  };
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
  const stats = statSync(resolved);
  const manifestPath = stats.isDirectory()
    ? resolvePath(resolved, "manifest.json")
    : resolved;
  const rootDir = dirname(manifestPath);
  const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  const collection = decodeManifest(parsed);
  return { rootDir, manifestPath, collection };
}

export function readPersistedOutcome(
  rootDir: string,
  entry: EvidenceReference,
): PersistedOutcome {
  const filePath = resolveEvidencePath(rootDir, entry.path);
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  const outcome = decodePersistedOutcome(parsed);
  if (outcome.contract !== entry.contract)
    throw new Error(
      `Outcome contract mismatch for ${entry.path}: manifest declares ${entry.contract}, file contains ${outcome.contract}`,
    );
  if (outcome.scope !== entry.scope)
    throw new Error(
      `Outcome scope mismatch for ${entry.path}: manifest declares ${entry.scope}, file contains ${outcome.scope}`,
    );
  return outcome;
}
