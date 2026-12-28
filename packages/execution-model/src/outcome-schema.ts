// Authoritative JSON Schema (Draft 2020-12) definitions owned by execution-model
// for serialized domain outcomes, derived without remodeling existing domain types.
import type { ExecutionOutcome, MaterialiseOutcome } from "./binding.ts";
import type { MaterialisationOutcome } from "./materialisation.ts";

/** Serialized representation of an Error value in persisted execution data. */
export type SerializedError = Readonly<{
  name: string;
  message: string;
}>;

/** Mechanical JSON projection replacing runtime Error instances with SerializedError. */
export type ReplaceError<T> = T extends Error
  ? SerializedError
  : T extends readonly (infer U)[]
    ? readonly ReplaceError<U>[]
    : T extends object
      ? { readonly [K in keyof T]: ReplaceError<T[K]> }
      : T;

/** Persisted projection of ExecutionOutcome owned by execution-model. */
export type SerializedExecutionOutcome = ReplaceError<ExecutionOutcome>;

/**
 * Persisted projection of MaterialiseOutcome without embedding the separate
 * reusable Materialisation document.
 */
export type SerializedMaterialiseOutcome = ReplaceError<
  | Omit<Extract<MaterialiseOutcome, { kind: "completed" }>, "materialisation">
  | Extract<MaterialiseOutcome, { kind: "failed" }>
>;

/** Persisted projection of MaterialisationOutcome owned by execution-model. */
export type SerializedReplayOutcome = ReplaceError<MaterialisationOutcome>;

export type JsonSchema = Readonly<Record<string, unknown>>;

/** Authoritative Draft 2020-12 $defs for execution-model outcome structures. */
export const executionOutcomeSchemaDefs: Readonly<Record<string, JsonSchema>> =
  Object.freeze({
    SerializedError: {
      type: "object",
      required: ["name", "message"],
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1 },
        message: { type: "string" },
      },
    },
    PerformedAction: {
      type: "object",
      required: ["kind"],
      additionalProperties: false,
      properties: {
        kind: { type: "string", minLength: 1 },
        role: { type: "string" },
        name: { type: "string" },
        value: { type: "string" },
        detail: { type: "string" },
      },
    },
    CanonicalFailure: {
      type: "object",
      required: ["stepIndex", "relationship", "message"],
      additionalProperties: false,
      properties: {
        stepIndex: { type: "integer", minimum: 0 },
        relationship: { type: "string", minLength: 1 },
        message: { type: "string" },
      },
    },
    CheckResult: {
      type: "object",
      required: ["checkId", "kind", "status"],
      additionalProperties: false,
      properties: {
        checkId: { type: "string", minLength: 1 },
        kind: { type: "string", minLength: 1 },
        status: { enum: ["passed", "failed"] },
        message: { type: "string" },
      },
    },
    Locator: {
      oneOf: [
        {
          type: "object",
          required: ["kind", "locator", "features", "relations", "within"],
          additionalProperties: false,
          properties: {
            kind: { const: "accessible" },
            locator: { type: "string", minLength: 1 },
            unique: { const: true },
            role: { type: "string" },
            name: { type: "string" },
            description: { type: "string" },
            features: {
              type: "object",
              additionalProperties: { type: "string" },
            },
            relations: {
              type: "array",
              items: {
                type: "object",
                required: ["type", "target"],
                additionalProperties: false,
                properties: {
                  type: { type: "string", minLength: 1 },
                  target: { $ref: "#/$defs/Locator" },
                },
              },
            },
            within: { type: "array", items: { $ref: "#/$defs/Locator" } },
          },
        },
        {
          type: "object",
          required: ["kind", "locator", "extensions", "within"],
          additionalProperties: false,
          properties: {
            kind: { const: "custom" },
            locator: { type: "string", minLength: 1 },
            unique: { const: true },
            extensions: { type: "object" },
            within: { type: "array", items: { $ref: "#/$defs/Locator" } },
          },
        },
      ],
    },
    Expectation: {
      type: "object",
      required: ["subject", "locators"],
      additionalProperties: false,
      properties: {
        subject: { type: "string", minLength: 1 },
        locators: {
          type: "array",
          minItems: 1,
          items: { $ref: "#/$defs/Locator" },
        },
        count: { type: "integer", minimum: 0 },
        inside: { type: "array", items: { $ref: "#/$defs/Locator" } },
        absent: { const: true },
      },
    },
    PhysicalStep: {
      type: "object",
      required: ["kind"],
      additionalProperties: false,
      properties: {
        kind: { type: "string", minLength: 1 },
        target: { type: "array", items: { $ref: "#/$defs/Locator" } },
        params: { type: "object" },
      },
    },
    RecordedInteraction: {
      type: "object",
      required: ["inputMode", "steps"],
      additionalProperties: false,
      properties: {
        inputMode: { type: "string", minLength: 1 },
        steps: { type: "array", items: { $ref: "#/$defs/PhysicalStep" } },
      },
    },
    RelationshipMaterialisation: {
      type: "object",
      required: ["relationship", "destination", "before", "after"],
      additionalProperties: false,
      properties: {
        relationship: { type: "string", minLength: 1 },
        source: { type: "string", minLength: 1 },
        destination: { type: "string", minLength: 1 },
        direction: { enum: ["forward", "backward"] },
        before: { type: "array", items: { $ref: "#/$defs/Expectation" } },
        interaction: { $ref: "#/$defs/RecordedInteraction" },
        fallback: { $ref: "#/$defs/RecordedInteraction" },
        after: { type: "array", items: { $ref: "#/$defs/Expectation" } },
        temporary: { const: true },
        assumed: { type: "array", items: { type: "string" } },
        effect: {
          oneOf: [
            {
              type: "object",
              required: ["id", "standing", "expectations"],
              additionalProperties: false,
              properties: {
                id: { type: "string", minLength: 1 },
                standing: { const: "verified" },
                expectations: {
                  type: "array",
                  items: { $ref: "#/$defs/Expectation" },
                },
              },
            },
            {
              type: "object",
              required: ["id", "standing"],
              additionalProperties: false,
              properties: {
                id: { type: "string", minLength: 1 },
                standing: { const: "unverified" },
              },
            },
          ],
        },
      },
    },
    TakenStep: {
      type: "object",
      required: ["relationship", "performed"],
      additionalProperties: false,
      properties: {
        relationship: { type: "string", minLength: 1 },
        performed: {
          type: "array",
          items: { $ref: "#/$defs/PerformedAction" },
        },
        canonicalFailure: { $ref: "#/$defs/CanonicalFailure" },
        checks: { type: "array", items: { $ref: "#/$defs/CheckResult" } },
      },
    },
    ExecutionStep: {
      type: "object",
      required: ["relationship", "performed", "outcome", "trace"],
      additionalProperties: false,
      properties: {
        relationship: { type: "string", minLength: 1 },
        performed: {
          type: "array",
          items: { $ref: "#/$defs/PerformedAction" },
        },
        canonicalFailure: { $ref: "#/$defs/CanonicalFailure" },
        checks: { type: "array", items: { $ref: "#/$defs/CheckResult" } },
        outcome: { type: "string" },
        materialisation: { $ref: "#/$defs/RelationshipMaterialisation" },
        trace: { type: "string" },
      },
    },
    FailedStep: {
      type: "object",
      required: ["stepIndex", "relationship", "performed"],
      additionalProperties: false,
      properties: {
        stepIndex: { type: "integer", minimum: 0 },
        relationship: { type: "string", minLength: 1 },
        performed: {
          type: "array",
          items: { $ref: "#/$defs/PerformedAction" },
        },
        canonicalFailure: { $ref: "#/$defs/CanonicalFailure" },
      },
    },
    MaterialisationResult: {
      type: "object",
      required: ["unverified", "assumed", "checks", "canonicalFailures"],
      additionalProperties: false,
      properties: {
        unverified: { type: "array", items: { type: "string" } },
        assumed: { type: "array", items: { type: "string" } },
        checks: { type: "array", items: { $ref: "#/$defs/CheckResult" } },
        canonicalFailures: {
          type: "array",
          items: { $ref: "#/$defs/CanonicalFailure" },
        },
      },
    },
    ExecutionOutcome: {
      oneOf: [
        {
          type: "object",
          required: ["kind", "steps", "summary"],
          additionalProperties: false,
          properties: {
            kind: { const: "completed" },
            steps: { type: "array", items: { $ref: "#/$defs/ExecutionStep" } },
            summary: { type: "string" },
          },
        },
        {
          type: "object",
          required: ["kind", "steps", "error"],
          additionalProperties: false,
          properties: {
            kind: { const: "failed" },
            steps: { type: "array", items: { $ref: "#/$defs/ExecutionStep" } },
            failedStep: { $ref: "#/$defs/FailedStep" },
            error: { $ref: "#/$defs/SerializedError" },
          },
        },
      ],
    },
    MaterialiseOutcome: {
      oneOf: [
        {
          type: "object",
          required: ["kind", "steps"],
          additionalProperties: false,
          properties: {
            kind: { const: "completed" },
            steps: { type: "array", items: { $ref: "#/$defs/ExecutionStep" } },
          },
        },
        {
          type: "object",
          required: ["kind", "steps", "error"],
          additionalProperties: false,
          properties: {
            kind: { const: "failed" },
            steps: { type: "array", items: { $ref: "#/$defs/ExecutionStep" } },
            failedStep: { $ref: "#/$defs/FailedStep" },
            error: { $ref: "#/$defs/SerializedError" },
          },
        },
      ],
    },
    ReplayOutcome: {
      oneOf: [
        {
          type: "object",
          required: ["kind", "steps", "result"],
          additionalProperties: false,
          properties: {
            kind: { const: "completed" },
            steps: { type: "array", items: { $ref: "#/$defs/TakenStep" } },
            result: { $ref: "#/$defs/MaterialisationResult" },
          },
        },
        {
          type: "object",
          required: ["kind", "steps", "error"],
          additionalProperties: false,
          properties: {
            kind: { const: "failed" },
            steps: { type: "array", items: { $ref: "#/$defs/TakenStep" } },
            failedStep: { $ref: "#/$defs/FailedStep" },
            error: { $ref: "#/$defs/SerializedError" },
          },
        },
      ],
    },
  });

/**
 * Evaluates the small JSON Schema Draft 2020-12 subset used by Mesh's authoritative
 * contract schemas, returning the first validation failure or undefined when valid.
 */
function checkSchema(
  schema: JsonSchema,
  value: unknown,
  defs: Readonly<Record<string, JsonSchema>>,
  path: string,
): string | undefined {
  if (typeof schema.$ref === "string") {
    const prefix = "#/$defs/";
    if (!schema.$ref.startsWith(prefix))
      return `${path}: unsupported $ref ${schema.$ref}`;
    const target = defs[schema.$ref.slice(prefix.length)];
    if (!target) return `${path}: missing $ref ${schema.$ref}`;
    return checkSchema(target, value, defs, path);
  }
  if ("const" in schema && value !== schema.const)
    return `${path}: expected ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value))
    return `${path}: expected one of ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}`;
  if (Array.isArray(schema.oneOf)) {
    const errors: string[] = [];
    let matches = 0;
    for (const branch of schema.oneOf as readonly JsonSchema[]) {
      const error = checkSchema(branch, value, defs, path);
      if (error === undefined) matches++;
      else errors.push(error);
    }
    if (matches === 1) return undefined;
    return matches === 0
      ? `${path}: does not match any schema variant (${errors[0] ?? "invalid"})`
      : `${path}: matched multiple schema variants`;
  }
  if (schema.type === "string") {
    if (typeof value !== "string") return `${path}: expected string`;
    if (
      typeof schema.minLength === "number" &&
      value.trim().length < schema.minLength
    )
      return `${path}: expected non-empty string`;
    if (
      typeof schema.pattern === "string" &&
      !new RegExp(schema.pattern).test(value)
    )
      return `${path}: does not match pattern ${schema.pattern}`;
  } else if (schema.type === "integer") {
    if (typeof value !== "number" || !Number.isInteger(value))
      return `${path}: expected integer`;
    if (typeof schema.minimum === "number" && value < schema.minimum)
      return `${path}: expected >= ${schema.minimum}`;
  } else if (schema.type === "boolean") {
    if (typeof value !== "boolean") return `${path}: expected boolean`;
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) return `${path}: expected array`;
    if (typeof schema.minItems === "number" && value.length < schema.minItems)
      return `${path}: expected at least ${schema.minItems} item(s)`;
    const itemSchema = schema.items as JsonSchema | undefined;
    if (itemSchema) {
      for (let i = 0; i < value.length; i++) {
        const error = checkSchema(itemSchema, value[i], defs, `${path}[${i}]`);
        if (error !== undefined) return error;
      }
    }
  } else if (schema.type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return `${path}: expected object`;
    const record = value as Record<string, unknown>;
    const properties = (schema.properties ?? {}) as Readonly<
      Record<string, JsonSchema>
    >;
    if (Array.isArray(schema.required)) {
      for (const key of schema.required as readonly string[]) {
        if (!Object.hasOwn(record, key) || record[key] === undefined)
          return `${path}.${key}: missing required property`;
      }
    }
    for (const [key, entry] of Object.entries(record)) {
      if (entry === undefined) continue;
      if (Object.hasOwn(properties, key)) {
        const error = checkSchema(
          properties[key]!,
          entry,
          defs,
          `${path}.${key}`,
        );
        if (error !== undefined) return error;
      } else if (schema.additionalProperties === false) {
        return `${path}.${key}: unexpected property`;
      } else if (
        typeof schema.additionalProperties === "object" &&
        schema.additionalProperties !== null
      ) {
        const error = checkSchema(
          schema.additionalProperties as JsonSchema,
          entry,
          defs,
          `${path}.${key}`,
        );
        if (error !== undefined) return error;
      }
    }
  }
  return undefined;
}

export function assertJsonSchema(
  schema: JsonSchema,
  value: unknown,
  label = "document",
): void {
  const defs = (schema.$defs ?? {}) as Readonly<Record<string, JsonSchema>>;
  const error = checkSchema(schema, value, defs, label);
  if (error !== undefined) throw new Error(error);
}
