// Pure, contract-agnostic, journey-agnostic EvidenceCollection domain values and transformations.
import type {
  DataContractId,
  DataProducer,
} from "@ux-app-patterns/execution-model";
import type { ExecutionScopeId, SuiteExecutionId } from "../suite.ts";

export const EVIDENCE_MANIFEST_CONTRACT = "mesh/evidence-manifest/v1" as const;

export type EvidenceAvailability = "in-progress" | "complete" | "interrupted";

export type ScopeAvailability =
  "planned" | "in-progress" | "complete" | "interrupted" | "skipped";

export type EvidenceScope = Readonly<{
  id: ExecutionScopeId;
  availability: ScopeAvailability;
}>;

export type EvidenceReference = Readonly<{
  scope: ExecutionScopeId;
  /**
   * Portable POSIX relative path rooted at the suite execution directory.
   * @minLength 1
   */
  path: string;
  contract: DataContractId;
  /** @minLength 1 */
  mediaType?: string;
  producer?: DataProducer;
  availability: EvidenceAvailability;
}>;

export type EvidenceCollection = Readonly<{
  version: 1;
  contract: typeof EVIDENCE_MANIFEST_CONTRACT;
  suiteExecution: SuiteExecutionId;
  availability: EvidenceAvailability;
  scopes: readonly EvidenceScope[];
  entries: readonly EvidenceReference[];
}>;

export function assertPortableRelativePath(
  value: string,
  label = "path",
): string {
  if (
    !value.trim() ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    /^[a-zA-Z]:/.test(value)
  )
    throw new Error(
      `${label} must be a portable POSIX relative path, got: ${value}`,
    );
  for (const segment of value.split("/")) {
    if (!segment || segment === "." || segment === "..")
      throw new Error(
        `${label} must not contain empty, '.' or '..' segments, got: ${value}`,
      );
  }
  return value;
}

export function emptyCollection(
  suiteExecution: SuiteExecutionId,
  plannedScopes: readonly ExecutionScopeId[] = [],
): EvidenceCollection {
  if (!suiteExecution.trim())
    throw new Error("suiteExecution must be a non-empty string");
  const seen = new Set<string>();
  const scopes: EvidenceScope[] = plannedScopes.map((id) => {
    if (!id.trim()) throw new Error("Planned scope id must be non-empty");
    if (seen.has(id)) throw new Error(`Duplicate planned scope: ${id}`);
    seen.add(id);
    return Object.freeze({ id, availability: "planned" });
  });
  return Object.freeze({
    version: 1,
    contract: EVIDENCE_MANIFEST_CONTRACT,
    suiteExecution,
    availability: "in-progress",
    scopes: Object.freeze(scopes),
    entries: Object.freeze([]),
  });
}

export function transitionScope(
  collection: EvidenceCollection,
  scopeId: ExecutionScopeId,
  availability: ScopeAvailability,
): EvidenceCollection {
  if (!scopeId.trim()) throw new Error("scopeId must be a non-empty string");
  const next = Object.freeze({ id: scopeId, availability });
  const index = collection.scopes.findIndex((scope) => scope.id === scopeId);
  const scopes =
    index === -1
      ? [...collection.scopes, next]
      : collection.scopes.map((scope, i) => (i === index ? next : scope));
  return Object.freeze({
    ...collection,
    scopes: Object.freeze(scopes),
  });
}

export function addEvidence(
  collection: EvidenceCollection,
  reference: EvidenceReference,
): EvidenceCollection {
  if (!reference.contract.trim())
    throw new Error("Evidence contract must be a non-empty string");
  assertPortableRelativePath(reference.path, "entry.path");
  if (!collection.scopes.some((scope) => scope.id === reference.scope))
    throw new Error(
      `Cannot register evidence for undeclared execution scope: ${reference.scope}`,
    );
  const frozen = Object.freeze({
    scope: reference.scope,
    path: reference.path,
    contract: reference.contract,
    ...(reference.mediaType !== undefined && {
      mediaType: reference.mediaType,
    }),
    ...(reference.producer !== undefined && {
      producer: Object.freeze({ ...reference.producer }),
    }),
    availability: reference.availability,
  });
  const index = collection.entries.findIndex(
    (entry) => entry.scope === frozen.scope && entry.path === frozen.path,
  );
  const entries =
    index === -1
      ? [...collection.entries, frozen]
      : collection.entries.map((entry, i) => (i === index ? frozen : entry));
  return Object.freeze({
    ...collection,
    entries: Object.freeze(entries),
  });
}

/** Derives final collection availability purely from scope and entry completeness. */
export function finalizeCollection(
  collection: EvidenceCollection,
): EvidenceCollection {
  const complete =
    collection.scopes.every(
      (scope) =>
        scope.availability === "complete" || scope.availability === "skipped",
    ) && collection.entries.every((entry) => entry.availability === "complete");
  return Object.freeze({
    ...collection,
    availability: complete ? "complete" : "interrupted",
  });
}

/** Enforces relational manifest invariants beyond structural JSON Schema validation. */
export function assertManifestInvariants(
  collection: EvidenceCollection,
): EvidenceCollection {
  const seenScopes = new Set<string>();
  for (const scope of collection.scopes) {
    if (!scope.id.trim())
      throw new Error("Manifest scope id must be non-empty");
    if (seenScopes.has(scope.id))
      throw new Error(`Duplicate scope in manifest.scopes: ${scope.id}`);
    seenScopes.add(scope.id);
  }
  const seenEntries = new Set<string>();
  for (let i = 0; i < collection.entries.length; i++) {
    const entry = collection.entries[i]!;
    if (!entry.contract.trim())
      throw new Error(`manifest.entries[${i}].contract must be non-empty`);
    assertPortableRelativePath(entry.path, `manifest.entries[${i}].path`);
    if (!seenScopes.has(entry.scope))
      throw new Error(
        `manifest.entries[${i}] references undeclared scope ${entry.scope}`,
      );
    const key = `${entry.scope}\0${entry.path}`;
    if (seenEntries.has(key))
      throw new Error(
        `Duplicate entry in manifest.entries for scope ${entry.scope} and path ${entry.path}`,
      );
    seenEntries.add(key);
  }
  return collection;
}
