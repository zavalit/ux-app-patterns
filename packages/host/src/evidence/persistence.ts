// Stateless persistence boundary for EvidenceCollection manifests and portable artifacts.
// Contract-agnostic: knows nothing about specific outcome or artifact formats.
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
import type { DataProducer } from "@ux-app-patterns/execution-model";
import {
  assertPortableRelativePath,
  decodeManifest,
  type EvidenceCollection,
  type EvidenceReference,
} from "./collection.ts";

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

export function writeEvidenceJson(
  rootDir: string,
  scopeDir: string,
  fileName: string,
  data: unknown,
): string {
  const filePath = resolvePath(scopeDir, fileName);
  const portablePath = relativizeEvidencePath(rootDir, scopeDir, filePath);
  writeAtomicJson(filePath, data);
  return portablePath;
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
