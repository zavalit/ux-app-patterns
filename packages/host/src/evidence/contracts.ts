// Evidence data contracts shared by the write and the read side: the generic execution and
// scope records, and the file name convention that ties metadata to its data product.
import { readFileSync } from "node:fs";
import { Ajv, type ValidateFunction } from "ajv";
import {
  DATA_FORMAT_CONTRACT,
  FORMAT_METADATA_SUFFIX,
  type DataContractId,
  type DataFormat,
} from "@ux-app-patterns/execution-model";
import type { ExecutionScopeId, SuiteExecutionId } from "../suite.ts";
import dataFormatSchema from "./schemas/data-format.schema.json" with { type: "json" };
import executionSchema from "./schemas/execution.schema.json" with { type: "json" };
import scopeSchema from "./schemas/scope.schema.json" with { type: "json" };

export const EXECUTION_CONTRACT = "mesh/execution/v1" as const;
export const EVIDENCE_SCOPE_CONTRACT = "mesh/evidence-scope/v1" as const;

export const EXECUTION_FILE = "execution.json";
export const SCOPE_FILE = "scope.json";

/** Appended to the full file name of a data product, so metadata names exactly one file. */
export const SCHEMA_METADATA_SUFFIX = ".schema.json";
export { FORMAT_METADATA_SUFFIX };

/** `running` until every requested operation was performed or an unexpected error stopped them. */
export type ExecutionLifecycle = "running" | "finished" | "interrupted";

/**
 * - `planned`: allocated, not started.
 * - `in-progress`: its work started and has not ended, or its process died.
 * - `complete`: its work returned, its producers have stopped, and its outcome is published.
 *   Says nothing about whether the journey succeeded.
 * - `interrupted`: its work ended unexpectedly, or its evidence could not be published.
 * - `skipped`: its work was not going to run.
 */
export type ScopeAvailability =
  "planned" | "in-progress" | "complete" | "interrupted" | "skipped";

export type ExecutionRecord = Readonly<{
  contract: typeof EXECUTION_CONTRACT;
  version: 1;
  suiteExecution: SuiteExecutionId;
  lifecycle: ExecutionLifecycle;
}>;

export type ScopeRecord = Readonly<{
  contract: typeof EVIDENCE_SCOPE_CONTRACT;
  version: 1;
  id: ExecutionScopeId;
  suiteExecution: SuiteExecutionId;
  availability: ScopeAvailability;
}>;

/** Binds a structured data contract's identifier to its schema and validator. */
export type JsonContract<T> = Readonly<{
  id: DataContractId;
  schema: object;
  decode(raw: unknown): T;
}>;

const ajv = new Ajv({ allErrors: true });

export function defineJsonContract<T>(
  id: string,
  schema: object,
): JsonContract<T> {
  const validate: ValidateFunction<T> = ajv.compile<T>(schema);
  return Object.freeze({
    id,
    schema,
    decode(raw: unknown): T {
      if (!validate(raw))
        throw new Error(`Invalid ${id}: ${ajv.errorsText(validate.errors)}`);
      return raw;
    },
  });
}

export const readJson = (filePath: string): unknown =>
  JSON.parse(readFileSync(filePath, "utf8"));

/**
 * The contract a published schema declares; throws unless it is a valid JSON Schema with an
 * `$id`. Does not compile it: every scope carries its own copy, and one Ajv instance accepts
 * an `$id` only once.
 */
export function contractOfSchema(raw: unknown): DataContractId {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("$id" in raw) ||
    typeof raw.$id !== "string" ||
    !raw.$id
  )
    throw new Error("schema has no $id");
  const schema: object = raw;
  if (!ajv.validateSchema(schema))
    throw new Error(`invalid JSON Schema: ${ajv.errorsText(ajv.errors)}`);
  return raw.$id;
}

export const executionContract = defineJsonContract<ExecutionRecord>(
  EXECUTION_CONTRACT,
  executionSchema,
);
export const scopeContract = defineJsonContract<ScopeRecord>(
  EVIDENCE_SCOPE_CONTRACT,
  scopeSchema,
);
export const dataFormatContract = defineJsonContract<DataFormat>(
  DATA_FORMAT_CONTRACT,
  dataFormatSchema,
);
