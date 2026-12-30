// Write side of the evidence convention: every record and data product is published on its own,
// inside the directory of its execution or scope. Nothing here knows what the work means.
import { randomUUID } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, resolve as resolvePath } from "node:path";
import { asError, errorMessage } from "../errors.ts";
import type { ExecutionScope, LoadedSuite } from "../suite.ts";
import {
  EVIDENCE_SCOPE_CONTRACT,
  EXECUTION_CONTRACT,
  EXECUTION_FILE,
  executionContract,
  readJson,
  SCHEMA_METADATA_SUFFIX,
  SCOPE_FILE,
  scopeContract,
  type ExecutionLifecycle,
  type JsonContract,
  type ScopeAvailability,
} from "./contracts.ts";

export type EvidenceSuiteTarget = Pick<LoadedSuite, "executionId" | "rootDir">;

/** The part of an execution scope that evidence depends on. */
export type EvidenceScope = Pick<
  ExecutionScope,
  "id" | "suiteExecution" | "directory"
>;

export type StructuredEvidence<D> = Readonly<{
  fileName: string;
  data: D;
  contract: JsonContract<D>;
}>;

const jsonText = (value: unknown): string =>
  JSON.stringify(value, null, 2) + "\n";

function validText<T>(contract: JsonContract<T>, data: T): string {
  const text = jsonText(data);
  contract.decode(JSON.parse(text));
  return text;
}

/** Writes a temporary sibling first, so `filePath` only ever appears with its full content. */
function writeAtomicText(
  filePath: string,
  content: string,
  place: (from: string, to: string) => void = renameSync,
): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tempPath = resolvePath(
    dir,
    `.${basename(filePath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`,
  );
  try {
    writeFileSync(tempPath, content, { encoding: "utf8", flag: "wx" });
    place(tempPath, filePath);
  } finally {
    try {
      unlinkSync(tempPath);
    } catch (cleanupError) {
      void cleanupError;
    }
  }
}

export function writeAtomicJson(filePath: string, value: unknown): void {
  writeAtomicText(filePath, jsonText(value));
}

/** Fails if `filePath` exists: linking never replaces, unlike renaming. */
const createText = (filePath: string, content: string): void =>
  writeAtomicText(filePath, content, linkSync);

const errorsOf = (what: string, write: () => void): readonly string[] => {
  try {
    write();
    return [];
  } catch (cause) {
    return [`${what}: ${errorMessage(cause)}`];
  }
};

const executionFile = ({ rootDir }: EvidenceSuiteTarget): string =>
  resolvePath(rootDir, EXECUTION_FILE);

const executionText = (
  { executionId }: EvidenceSuiteTarget,
  lifecycle: ExecutionLifecycle,
): string =>
  validText(executionContract, {
    contract: EXECUTION_CONTRACT,
    version: 1,
    suiteExecution: executionId,
    lifecycle,
  });

/** Establishes the execution directory; refuses one that already holds an execution. */
export function beginExecution(suite: EvidenceSuiteTarget): void {
  createText(executionFile(suite), executionText(suite, "running"));
}

export const finishExecution = (
  suite: EvidenceSuiteTarget,
  lifecycle: Exclude<ExecutionLifecycle, "running">,
): readonly string[] =>
  errorsOf(`execution record (${lifecycle})`, () =>
    writeAtomicText(executionFile(suite), executionText(suite, lifecycle)),
  );

const scopeFile = ({ directory }: EvidenceScope): string =>
  resolvePath(directory.path, SCOPE_FILE);

const scopeText = (
  { id, suiteExecution }: EvidenceScope,
  availability: ScopeAvailability,
): string =>
  validText(scopeContract, {
    contract: EVIDENCE_SCOPE_CONTRACT,
    version: 1,
    id,
    suiteExecution,
    availability,
  });

const markScope = (
  scope: EvidenceScope,
  availability: ScopeAvailability,
): readonly string[] =>
  errorsOf(`scope record (${scope.id}, ${availability})`, () =>
    writeAtomicText(scopeFile(scope), scopeText(scope, availability)),
  );

/** Establishes the scope before its work starts; refuses a directory that already is one. */
export function planScope<S extends EvidenceScope>(scope: S): S {
  createText(scopeFile(scope), scopeText(scope, "planned"));
  return scope;
}

/** A scope is used once. Guards against reuse, not against concurrent processes. */
function requirePlanned(scope: EvidenceScope): void {
  const { availability } = scopeContract.decode(readJson(scopeFile(scope)));
  if (availability !== "planned")
    throw new Error(`Scope ${scope.id} is already ${availability}`);
}

/** Records that the work of a planned scope is not going to run. */
export const skipScope = (scope: EvidenceScope): readonly string[] =>
  errorsOf(`scope record (${scope.id}, skipped)`, () => {
    requirePlanned(scope);
    writeAtomicText(scopeFile(scope), scopeText(scope, "skipped"));
  });

/**
 * Publishes one structured data product and never replaces one. Writes the metadata last: a
 * data file counts as published once its metadata exists.
 */
export function publishJson<D>(
  { directory }: EvidenceScope,
  { fileName, data, contract }: StructuredEvidence<D>,
): void {
  const dataPath = resolvePath(directory.path, fileName);
  createText(dataPath, validText(contract, data));
  createText(`${dataPath}${SCHEMA_METADATA_SUFFIX}`, jsonText(contract.schema));
}

/** The original error, unchanged unless recording the interruption failed as well. */
const interruption = (cause: unknown, errors: readonly string[]): Error =>
  errors.length
    ? new Error([errorMessage(cause), ...errors].join("\n"), { cause })
    : asError(cause);

/**
 * Performs the work of one planned scope and publishes its outcome. Rejects before the work
 * starts, leaving the scope as it is, unless the scope is still `planned`. Evidence that cannot
 * be published is returned as `errors` next to the output, and the scope is then not `complete`.
 */
export async function withEvidence<O, D>(
  scope: EvidenceScope,
  work: () => Promise<O>,
  productOf: (output: O) => StructuredEvidence<D>,
): Promise<Readonly<{ output: O; errors: readonly string[] }>> {
  requirePlanned(scope);
  const started = markScope(scope, "in-progress");
  try {
    const output = await work();
    const errors = [
      ...started,
      ...errorsOf(`evidence persistence (${scope.id})`, () =>
        publishJson(scope, productOf(output)),
      ),
    ];
    return {
      output,
      errors: [
        ...errors,
        ...markScope(scope, errors.length ? "interrupted" : "complete"),
      ],
    };
  } catch (cause) {
    throw interruption(cause, [...started, ...markScope(scope, "interrupted")]);
  }
}
