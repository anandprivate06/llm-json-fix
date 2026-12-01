import { describe, expect, it } from "vitest";
import { extractJson, JsonRepairError, repairJson } from "../src/index.js";
import { REPAIR_CASES, UNREPAIRABLE } from "./fixtures/cases.js";

describe("repairJson fixtures", () => {
  it.each(REPAIR_CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const r = repairJson(c.input);
    expect(r.value).toEqual(c.expected);
    // The serialized output is always valid JSON that round-trips to the value.
    expect(JSON.parse(r.json)).toEqual(c.expected);
    const codes = r.details.map((d) => d.code);
    if (c.codes) {
      if (c.codes.length === 0) expect(codes).toEqual([]);
      for (const code of c.codes) expect(codes).toContain(code);
    }
    if (c.complete !== undefined) expect(r.complete).toBe(c.complete);
  });

  it.each(UNREPAIRABLE.map((c) => [c.name, c.input] as const))("rejects %s", (_name, input) => {
    expect(() => repairJson(input)).toThrow(JsonRepairError);
  });
});

describe("repairJson behaviour", () => {
  it("returns no repairs for valid JSON", () => {
    const r = repairJson('{"a":[1,2,{"b":null}]}');
    expect(r.repairs).toEqual([]);
    expect(r.details).toEqual([]);
    expect(r.complete).toBe(true);
  });

  it("summarizes repeated repairs with a count", () => {
    const r = repairJson("{a: 1, b: 2, c: 3}");
    expect(r.repairs).toContain("quoted unquoted keys (x3)");
  });

  it("reports positions for each repair", () => {
    const r = repairJson('{"a": 1,}');
    const d = r.details.find((x) => x.code === "trailing_comma");
    expect(d?.position).toBe(8);
  });

  it("does not pollute prototypes via __proto__", () => {
    const r = repairJson<Record<string, unknown>>("{'__proto__': {'polluted': true}}");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(r.value)).toBe(Object.prototype);
    expect(Object.keys(r.value)).toEqual(["__proto__"]);
  });

  it("does not treat Object.prototype names as literals", () => {
    expect(repairJson("{a: toString}").value).toEqual({ a: "toString" });
    expect(repairJson("[constructor]").value).toEqual(["constructor"]);
  });

  it("enforces maxLength", () => {
    expect(() => repairJson('{"a": 1}', { maxLength: 3 })).toThrow(/maxLength/);
  });

  it("enforces maxDepth instead of overflowing the stack", () => {
    const deep = "[".repeat(10_000);
    expect(() => repairJson(deep)).toThrow(/depth/);
    expect(repairJson("[[[1,]]]", { maxDepth: 3 }).value).toEqual([[[1]]]);
    expect(() => repairJson("[[[1,]]]", { maxDepth: 2 })).toThrow(/depth/);
  });

  it("can skip extraction", () => {
    expect(() => repairJson('Answer: {"a": 1}', { extract: false })).toThrow(JsonRepairError);
  });

  it("rejects non-string input", () => {
    expect(() => repairJson(42 as unknown as string)).toThrow(TypeError);
  });

  it("accepts a bare scalar when it is the whole input", () => {
    expect(repairJson("42").value).toBe(42);
    expect(repairJson("'yes'").value).toBe("yes");
    expect(repairJson("True").value).toBe(true);
  });

  it("handles large inputs in reasonable time", () => {
    const items = Array.from({ length: 20_000 }, (_, i) => `{id: ${i}, name: 'item ${i}',}`);
    const text = `Here: [${items.join(",\n")}`;
    const start = Date.now();
    const r = repairJson<unknown[]>(text);
    expect(r.value).toHaveLength(20_000);
    expect(Date.now() - start).toBeLessThan(5_000);
  });
});

describe("extractJson", () => {
  it("returns input that starts with JSON unchanged", () => {
    expect(extractJson('  {"a":1} trailing')).toEqual({ text: '{"a":1} trailing' });
  });

  it("prefers the longest bracketed span", () => {
    expect(extractJson('see [1] then {"a": {"b": 1}} ok').text).toBe('{"a": {"b": 1}}');
  });

  it("ignores brackets inside strings when finding spans", () => {
    expect(extractJson('x {"a": "}"} y').text).toBe('{"a": "}"}');
  });

  it("returns the rest of the text for an unbalanced span", () => {
    expect(extractJson('Result: {"a": [1, 2').text).toBe('{"a": [1, 2');
  });
});

describe("pathological input (regression: quadratic extraction)", () => {
  // Untrusted LLM output must not be able to burn CPU. Each case is ~200 KB.
  const longBest = `[${"1,".repeat(60_000)}]`;
  const cases: [string, string][] = [
    ["100k open brackets", "[".repeat(100_000)],
    ["100k open brackets after prose", `x ${"[".repeat(100_000)}`],
    ['20k {"a":[ repeats', '{"a":['.repeat(20_000)],
    ['20k {"a":[ repeats after prose', `Here: ${'{"a":['.repeat(20_000)}`],
    // Old code re-scanned every nested bracket of a span that was not the best one: O(n^2).
    [
      "deep balanced nest after a longer span",
      `x ${longBest} ${"[".repeat(20_000)}${"]".repeat(20_000)} end`,
    ],
    [
      "nested object chain after a longer span",
      `x ${longBest} ${'{"a":'.repeat(8_000)}1${"}".repeat(8_000)} end`,
    ],
    ["many short spans", `x ${"[]{}".repeat(50_000)}`],
    ["alternating open/close noise", `x ${"[{]".repeat(70_000)}`],
  ];

  it.each(cases)("%s finishes quickly", (_name, input) => {
    const start = performance.now();
    extractJson(input);
    try {
      repairJson(input);
    } catch (err) {
      expect(err).toBeInstanceOf(JsonRepairError);
    }
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("caps bracket depth during extraction", () => {
    const input = `note ${"[".repeat(1_000)}1${"]".repeat(1_000)} end`;
    expect(extractJson(input).text.endsWith(" end")).toBe(true);
  });

  it("enforces maxLength in extractJson", () => {
    expect(() => extractJson("x [1]", 3)).toThrow(/maxLength/);
  });
});
