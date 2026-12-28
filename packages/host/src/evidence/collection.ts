// Pure, contract-agnostic, journey-agnostic EvidenceCollection domain and manifest schema.
import {
  assertJsonSchema,
  type DataContractId,
  type DataProducer,
  type JsonSchema,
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
  /** Portable POSIX relative path rooted at the suite execution directory. */
  path: string;
  contract: DataContractId;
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

/** Authoritative Draft 2020-12 JSON Schema for mesh/evidence-manifest/v1. */
export const evidenceManifestSchema: JsonSchema = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: EVIDENCE_MANIFEST_CONTRACT,
  type: "object",
  required: [
    "version",
    "contract",
    "suiteExecution",
    "availability",
    "scopes",
    "entries",
  ],
  additionalProperties: false,
  $defs: {
    EvidenceAvailability: {
      enum: ["in-progress", "complete", "interrupted"],
    },
    ScopeAvailability: {
      enum: ["planned", "in-progress", "complete", "interrupted", "skipped"],
    },
    DataProducer: {
      type: "object",
      required: ["name"],
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1 },
        version: { type: "string", minLength: 1 },
      },
    },
    EvidenceScope: {
      type: "object",
      required: ["id", "availability"],
      additionalProperties: false,
      properties: {
        id: { type: "string", minLength: 1 },
        availability: { $ref: "#/$defs/ScopeAvailability" },
      },
    },
    EvidenceReference: {
      type: "object",
      required: ["scope", "path", "contract", "availability"],
      additionalProperties: false,
      properties: {
        scope: { type: "string", minLength: 1 },
        path: { type: "string", minLength: 1 },
        contract: { type: "string", minLength: 1 },
        mediaType: { type: "string", minLength: 1 },
        producer: { $ref: "#/$defs/DataProducer" },
        availability: { $ref: "#/$defs/EvidenceAvailability" },
      },
    },
  },
  properties: {
    version: { const: 1 },
    contract: { const: EVIDENCE_MANIFEST_CONTRACT },
    suiteExecution: { type: "string", minLength: 1 },
    availability: { $ref: "#/$defs/EvidenceAvailability" },
    scopes: { type: "array", items: { $ref: "#/$defs/EvidenceScope" } },
    entries: { type: "array", items: { $ref: "#/$defs/EvidenceReference" } },
  },
});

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

export function decodeManifest(raw: unknown): EvidenceCollection {
  assertJsonSchema(evidenceManifestSchema, raw, "manifest");
  const candidate = raw as EvidenceCollection;
  const seenScopes = new Set<string>();
  for (const scope of candidate.scopes) {
    if (seenScopes.has(scope.id))
      throw new Error(`Duplicate scope in manifest.scopes: ${scope.id}`);
    seenScopes.add(scope.id);
  }
  const seenEntries = new Set<string>();
  for (let i = 0; i < candidate.entries.length; i++) {
    const entry = candidate.entries[i]!;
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
  return candidate;
}
