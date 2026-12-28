// Pure, journey-agnostic evidence collection algebra and manifest decoder.
// Zero filesystem dependencies and zero journey-specific scope fields.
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

const EVIDENCE_AVAILABILITIES: ReadonlySet<string> = new Set([
  "in-progress",
  "complete",
  "interrupted",
]);

const SCOPE_AVAILABILITIES: ReadonlySet<string> = new Set([
  "planned",
  "in-progress",
  "complete",
  "interrupted",
  "skipped",
]);

function requireNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${label} must be a non-empty string`);
  return value;
}

export function assertPortableRelativePath(
  value: unknown,
  label = "path",
): string {
  const path = requireNonEmptyString(value, label);
  if (
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("\0") ||
    /^[a-zA-Z]:/.test(path)
  )
    throw new Error(
      `${label} must be a portable POSIX relative path, got: ${path}`,
    );
  const segments = path.split("/");
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..")
      throw new Error(
        `${label} must not contain empty, '.' or '..' path segments, got: ${path}`,
      );
  }
  return path;
}

function validateEvidenceAvailability(
  value: unknown,
  label: string,
): EvidenceAvailability {
  if (typeof value !== "string" || !EVIDENCE_AVAILABILITIES.has(value))
    throw new Error(
      `${label} must be one of in-progress, complete, interrupted`,
    );
  return value as EvidenceAvailability;
}

function validateScopeAvailability(
  value: unknown,
  label: string,
): ScopeAvailability {
  if (typeof value !== "string" || !SCOPE_AVAILABILITIES.has(value))
    throw new Error(
      `${label} must be one of planned, in-progress, complete, interrupted, skipped`,
    );
  return value as ScopeAvailability;
}

function validateProducer(
  value: unknown,
  label: string,
): DataProducer | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  const record = value as Record<string, unknown>;
  const name = requireNonEmptyString(record.name, `${label}.name`);
  const version =
    record.version !== undefined
      ? requireNonEmptyString(record.version, `${label}.version`)
      : undefined;
  return Object.freeze({
    name,
    ...(version !== undefined && { version }),
  });
}

function validateEntry(value: unknown, label: string): EvidenceReference {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${label} must be an object`);
  const record = value as Record<string, unknown>;
  const scope = requireNonEmptyString(record.scope, `${label}.scope`);
  const path = assertPortableRelativePath(record.path, `${label}.path`);
  const contract = requireNonEmptyString(record.contract, `${label}.contract`);
  const mediaType =
    record.mediaType !== undefined
      ? requireNonEmptyString(record.mediaType, `${label}.mediaType`)
      : undefined;
  const producer = validateProducer(record.producer, `${label}.producer`);
  const availability = validateEvidenceAvailability(
    record.availability,
    `${label}.availability`,
  );
  return Object.freeze({
    scope,
    path,
    contract,
    ...(mediaType !== undefined && { mediaType }),
    ...(producer !== undefined && { producer }),
    availability,
  });
}

export function createCollection(
  suiteExecution: SuiteExecutionId,
  plannedScopes: readonly ExecutionScopeId[] = [],
): EvidenceCollection {
  const executionId = requireNonEmptyString(suiteExecution, "suiteExecution");
  const seen = new Set<string>();
  const scopes: EvidenceScope[] = [];
  for (let i = 0; i < plannedScopes.length; i++) {
    const id = requireNonEmptyString(plannedScopes[i], `plannedScopes[${i}]`);
    if (seen.has(id))
      throw new Error(`Duplicate planned execution scope: ${id}`);
    seen.add(id);
    scopes.push(Object.freeze({ id, availability: "planned" }));
  }
  return Object.freeze({
    version: 1,
    contract: EVIDENCE_MANIFEST_CONTRACT,
    suiteExecution: executionId,
    availability: "in-progress",
    scopes: Object.freeze(scopes),
    entries: Object.freeze([]),
  });
}

export function setScopeAvailability(
  collection: EvidenceCollection,
  scopeId: ExecutionScopeId,
  availability: ScopeAvailability,
): EvidenceCollection {
  const id = requireNonEmptyString(scopeId, "scopeId");
  const validAvailability = validateScopeAvailability(
    availability,
    "availability",
  );
  const index = collection.scopes.findIndex((scope) => scope.id === id);
  const updated = Object.freeze({ id, availability: validAvailability });
  const scopes =
    index === -1
      ? [...collection.scopes, updated]
      : collection.scopes.map((scope, i) => (i === index ? updated : scope));
  return Object.freeze({
    ...collection,
    scopes: Object.freeze(scopes),
  });
}

export function registerEvidence(
  collection: EvidenceCollection,
  reference: EvidenceReference,
): EvidenceCollection {
  const valid = validateEntry(reference, "entry");
  if (!collection.scopes.some((scope) => scope.id === valid.scope))
    throw new Error(
      `Cannot register evidence for undeclared execution scope: ${valid.scope}`,
    );
  const index = collection.entries.findIndex(
    (entry) => entry.scope === valid.scope && entry.path === valid.path,
  );
  const entries =
    index === -1
      ? [...collection.entries, valid]
      : collection.entries.map((entry, i) => (i === index ? valid : entry));
  return Object.freeze({
    ...collection,
    entries: Object.freeze(entries),
  });
}

export function setCollectionAvailability(
  collection: EvidenceCollection,
  availability: EvidenceAvailability,
): EvidenceCollection {
  return Object.freeze({
    ...collection,
    availability: validateEvidenceAvailability(availability, "availability"),
  });
}

export function entriesByScope(
  collection: EvidenceCollection,
  scope: ExecutionScopeId,
): readonly EvidenceReference[] {
  return collection.entries.filter((entry) => entry.scope === scope);
}

export function entriesByContract(
  collection: EvidenceCollection,
  contract: DataContractId,
): readonly EvidenceReference[] {
  return collection.entries.filter((entry) => entry.contract === contract);
}

export function decodeManifest(raw: unknown): EvidenceCollection {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error("Evidence manifest must be a JSON object");
  const record = raw as Record<string, unknown>;
  if (record.contract !== EVIDENCE_MANIFEST_CONTRACT)
    throw new Error(
      `Unsupported evidence manifest contract: ${String(record.contract)} (expected ${EVIDENCE_MANIFEST_CONTRACT})`,
    );
  if (record.version !== 1)
    throw new Error(
      `Unsupported evidence manifest version: ${String(record.version)} (expected 1)`,
    );
  const suiteExecution = requireNonEmptyString(
    record.suiteExecution,
    "manifest.suiteExecution",
  );
  const availability = validateEvidenceAvailability(
    record.availability,
    "manifest.availability",
  );
  if (!Array.isArray(record.scopes))
    throw new Error("manifest.scopes must be an array");
  const seenScopes = new Set<string>();
  const scopes: EvidenceScope[] = record.scopes.map((item, index) => {
    if (typeof item !== "object" || item === null || Array.isArray(item))
      throw new Error(`manifest.scopes[${index}] must be an object`);
    const scopeRecord = item as Record<string, unknown>;
    const id = requireNonEmptyString(
      scopeRecord.id,
      `manifest.scopes[${index}].id`,
    );
    if (seenScopes.has(id))
      throw new Error(`Duplicate scope in manifest.scopes: ${id}`);
    seenScopes.add(id);
    const scopeAvailability = validateScopeAvailability(
      scopeRecord.availability,
      `manifest.scopes[${index}].availability`,
    );
    return Object.freeze({ id, availability: scopeAvailability });
  });
  if (!Array.isArray(record.entries))
    throw new Error("manifest.entries must be an array");
  const seenKeys = new Set<string>();
  const entries: EvidenceReference[] = record.entries.map((item, index) => {
    const entry = validateEntry(item, `manifest.entries[${index}]`);
    if (!seenScopes.has(entry.scope))
      throw new Error(
        `manifest.entries[${index}] references undeclared scope ${entry.scope}`,
      );
    const key = `${entry.scope}\0${entry.path}`;
    if (seenKeys.has(key))
      throw new Error(
        `Duplicate entry in manifest.entries for scope ${entry.scope} and path ${entry.path}`,
      );
    seenKeys.add(key);
    return entry;
  });
  return Object.freeze({
    version: 1,
    contract: EVIDENCE_MANIFEST_CONTRACT,
    suiteExecution,
    availability,
    scopes: Object.freeze(scopes),
    entries: Object.freeze(entries),
  });
}
