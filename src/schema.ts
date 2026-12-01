import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import { SchemaValidationError, type ValidationIssue } from "./errors.js";
import { type RepairDetail, type RepairOptions, repairJson } from "./repair.js";

/** A JSON Schema document (draft-07 by default; draft 2020-12 when `$schema` says so). */
export type JsonSchema = Record<string, unknown> | boolean;

/**
 * Structural type for a Zod schema (v3 or v4). Zod is an optional peer
 * dependency: anything with a compatible `safeParse` works.
 */
export interface ZodLike<T = unknown> {
  safeParse(data: unknown):
    | { success: true; data: T }
    | {
        success: false;
        error: {
          issues: ReadonlyArray<{
            path: ReadonlyArray<PropertyKey>;
            message: string;
            code?: string;
          }>;
        };
      };
}

export type SchemaLike<T = unknown> = ZodLike<T> | JsonSchema;

/** Minimal surface of an Ajv instance, so you can pass your own (e.g. with `ajv-formats`). */
export interface AjvLike {
  compile(schema: JsonSchema): ValidateFunction;
}

export interface SchemaOptions {
  /** Your own Ajv instance (for formats, custom keywords, draft 2019-09...). */
  ajv?: AjvLike;
  /** Options passed to `repairJson`. */
  repair?: RepairOptions;
}

export type ParseResult<T> =
  | { ok: true; value: T; repairs: string[]; details: RepairDetail[] }
  | {
      ok: false;
      /** `parse`: no JSON could be recovered. `validate`: JSON was recovered but failed the schema. */
      stage: "parse" | "validate";
      errors: ValidationIssue[];
      /** The repaired value, when parsing succeeded. */
      value?: unknown;
      repairs: string[];
      details: RepairDetail[];
    };

export function isZodLike(schema: unknown): schema is ZodLike {
  return (
    typeof schema === "object" &&
    schema !== null &&
    typeof (schema as { safeParse?: unknown }).safeParse === "function"
  );
}

let defaultAjv: Ajv | undefined;
let defaultAjv2020: Ajv2020 | undefined;
const compiled = new WeakMap<AjvLike, WeakMap<object, ValidateFunction>>();

function ajvFor(schema: JsonSchema, custom?: AjvLike): AjvLike {
  if (custom) return custom;
  const opts = { allErrors: true, strict: false, logger: false as const, validateFormats: false };
  const draft = typeof schema === "object" ? schema.$schema : undefined;
  if (typeof draft === "string" && draft.includes("2020-12")) {
    defaultAjv2020 ??= new Ajv2020(opts);
    return defaultAjv2020;
  }
  defaultAjv ??= new Ajv(opts);
  return defaultAjv;
}

function compile(schema: JsonSchema, custom?: AjvLike): ValidateFunction {
  const ajv = ajvFor(schema, custom);
  if (typeof schema === "boolean") return ajv.compile(schema);
  let cache = compiled.get(ajv);
  if (!cache) {
    cache = new WeakMap();
    compiled.set(ajv, cache);
  }
  let fn = cache.get(schema);
  if (!fn) {
    fn = ajv.compile(schema);
    cache.set(schema, fn);
  }
  return fn;
}

function escapePointer(segment: PropertyKey): string {
  return String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
}

function fromAjv(err: ErrorObject): ValidationIssue {
  const p = err.params as Record<string, unknown>;
  switch (err.keyword) {
    case "required":
      return {
        path: `${err.instancePath}/${escapePointer(String(p.missingProperty))}`,
        message: "is required but missing",
        keyword: "required",
      };
    case "additionalProperties":
      return {
        path: `${err.instancePath}/${escapePointer(String(p.additionalProperty))}`,
        message: "is not allowed (additional property)",
        keyword: "additionalProperties",
      };
    case "enum":
      return {
        path: err.instancePath,
        message: `must be one of ${(p.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(", ")}`,
        keyword: "enum",
      };
    case "const":
      return {
        path: err.instancePath,
        message: `must equal ${JSON.stringify(p.allowedValue)}`,
        keyword: "const",
      };
    default:
      return { path: err.instancePath, message: err.message ?? "is invalid", keyword: err.keyword };
  }
}

/** Validates an already-parsed value. Returns an empty array when valid. */
export function validate<T>(
  value: unknown,
  schema: SchemaLike<T>,
  options: Pick<SchemaOptions, "ajv"> = {},
): { ok: true; value: T } | { ok: false; errors: ValidationIssue[] } {
  if (isZodLike(schema)) {
    const r = schema.safeParse(value);
    if (r.success) return { ok: true, value: r.data as T };
    return {
      ok: false,
      errors: r.error.issues.map((i) => ({
        path: i.path.length ? `/${i.path.map(escapePointer).join("/")}` : "",
        message: i.message,
        ...(i.code ? { keyword: i.code } : {}),
      })),
    };
  }
  const fn = compile(schema as JsonSchema, options.ajv);
  if (fn(value)) return { ok: true, value: value as T };
  const errors = (fn.errors ?? []).map(fromAjv);
  // `allErrors` can report the same problem several times through combinators; de-duplicate.
  const seen = new Set<string>();
  return {
    ok: false,
    errors: errors.filter((e) => {
      const k = `${e.path}\u0000${e.message}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }),
  };
}

/**
 * Repairs `text` and validates the result against a JSON Schema (via ajv) or a Zod schema.
 * Never throws for bad input; inspect `ok`.
 */
export function parseWithSchema<T = unknown>(
  text: string,
  schema: SchemaLike<T>,
  options: SchemaOptions = {},
): ParseResult<T> {
  let repaired: ReturnType<typeof repairJson>;
  try {
    repaired = repairJson(text, options.repair);
  } catch (err) {
    return {
      ok: false,
      stage: "parse",
      errors: [{ path: "", message: err instanceof Error ? err.message : String(err) }],
      repairs: [],
      details: [],
    };
  }
  const v = validate(repaired.value, schema, options);
  if (v.ok)
    return { ok: true, value: v.value, repairs: repaired.repairs, details: repaired.details };
  return {
    ok: false,
    stage: "validate",
    errors: v.errors,
    value: repaired.value,
    repairs: repaired.repairs,
    details: repaired.details,
  };
}

/** Like `parseWithSchema` but returns the value or throws `JsonRepairError` / `SchemaValidationError`. */
export function parseWithSchemaOrThrow<T = unknown>(
  text: string,
  schema: SchemaLike<T>,
  options: SchemaOptions = {},
): T {
  const repaired = repairJson(text, options.repair);
  const v = validate(repaired.value, schema, options);
  if (v.ok) return v.value;
  throw new SchemaValidationError(v.errors, repaired.value);
}
