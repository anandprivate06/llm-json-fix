import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  formatIssues,
  JsonRepairError,
  parseWithSchema,
  parseWithSchemaOrThrow,
  SchemaValidationError,
  validate,
} from "../src/index.js";

const personSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    age: { type: "integer", minimum: 0 },
    role: { enum: ["admin", "user"] },
    tags: { type: "array", items: { type: "string" } },
  },
  required: ["name", "age"],
  additionalProperties: false,
} as const;

describe("parseWithSchema (JSON Schema)", () => {
  it("repairs then validates", () => {
    const r = parseWithSchema("```json\n{name: 'Ada', age: 36, role: 'admin',}\n```", personSchema);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toEqual({ name: "Ada", age: 36, role: "admin" });
      expect(r.repairs.length).toBeGreaterThan(0);
    }
  });

  it("reports precise errors with JSON pointers", () => {
    const r = parseWithSchema(
      '{"age": -1, "role": "root", "tags": ["a", 2], "extra": 1}',
      personSchema,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.stage).toBe("validate");
    const lines = formatIssues(r.errors).split("\n");
    expect(lines).toContain("/name: is required but missing");
    expect(lines).toContain("/age: must be >= 0");
    expect(lines).toContain('/role: must be one of "admin", "user"');
    expect(lines).toContain("/tags/1: must be string");
    expect(lines).toContain("/extra: is not allowed (additional property)");
    expect(r.value).toMatchObject({ age: -1 });
  });

  it("returns stage=parse when nothing can be recovered", () => {
    const r = parseWithSchema("I cannot help with that.", personSchema);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.stage).toBe("parse");
      expect(r.errors[0]?.message).toMatch(/No JSON/);
    }
  });

  it("supports draft 2020-12 schemas", () => {
    const schema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "array",
      prefixItems: [{ type: "number" }, { type: "string" }],
      items: false,
    };
    expect(parseWithSchema("[1, 'a']", schema).ok).toBe(true);
    expect(parseWithSchema("[1, 'a', 3]", schema).ok).toBe(false);
  });

  it("escapes JSON pointer segments", () => {
    const schema = { type: "object", required: ["a/b", "c~d"] };
    const r = validate({}, schema);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.path)).toEqual(["/a~1b", "/c~0d"]);
  });

  it("caches compiled schemas", () => {
    const schema = { type: "number" };
    expect(validate(1, schema).ok).toBe(true);
    expect(validate("x", schema).ok).toBe(false);
  });

  it("accepts a custom ajv-like instance", () => {
    let compiled = 0;
    const ajv = {
      compile: () => {
        compiled++;
        const fn = (() => true) as unknown as import("ajv").ValidateFunction;
        return fn;
      },
    };
    expect(parseWithSchema('{"a":1}', { type: "string" }, { ajv }).ok).toBe(true);
    expect(compiled).toBe(1);
  });
});

describe("parseWithSchema (Zod)", () => {
  const Person = z.object({
    name: z.string(),
    age: z.number().int().nonnegative(),
    address: z.object({ city: z.string() }),
  });

  it("returns typed values", () => {
    const r = parseWithSchema("{name: 'Ada', age: 36, address: {city: 'London'}}", Person);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.address.city).toBe("London");
  });

  it("maps Zod issues to JSON pointers", () => {
    const r = parseWithSchema('{"name": 1, "age": 2.5, "address": {}}', Person);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const paths = r.errors.map((e) => e.path);
      expect(paths).toContain("/name");
      expect(paths).toContain("/age");
      expect(paths).toContain("/address/city");
    }
  });

  it("applies Zod transforms", () => {
    const S = z.object({ n: z.string().transform((s) => s.length) });
    const r = parseWithSchema("{n: 'abcd'}", S);
    expect(r.ok && r.value.n).toBe(4);
  });
});

describe("parseWithSchemaOrThrow", () => {
  it("returns the value", () => {
    expect(parseWithSchemaOrThrow("[1,2,]", { type: "array" })).toEqual([1, 2]);
  });

  it("throws SchemaValidationError with issues", () => {
    try {
      parseWithSchemaOrThrow('{"a": "x"}', {
        type: "object",
        properties: { a: { type: "number" } },
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(SchemaValidationError);
      expect((err as SchemaValidationError).issues[0]?.path).toBe("/a");
      expect((err as Error).message).toContain("/a: must be number");
    }
  });

  it("throws JsonRepairError when unparseable", () => {
    expect(() => parseWithSchemaOrThrow("nope", {})).toThrow(JsonRepairError);
  });
});
