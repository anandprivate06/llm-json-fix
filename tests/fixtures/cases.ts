import type { RepairCode } from "../../src/repair.js";

export interface RepairCase {
  name: string;
  input: string;
  expected: unknown;
  /** Repair codes that must be reported (others may also appear). */
  codes?: RepairCode[];
  /** Expected `complete` flag (defaults to not checked). */
  complete?: boolean;
}

/**
 * Broken outputs modelled on what chat models commonly return when asked for JSON.
 * Each case lists the value a careful human would recover.
 */
export const REPAIR_CASES: RepairCase[] = [
  // ---- Already valid -------------------------------------------------------
  {
    name: "valid object",
    input: '{"a": 1, "b": [true, null]}',
    expected: { a: 1, b: [true, null] },
    codes: [],
  },
  { name: "valid array", input: "[1, 2.5, -3e2]", expected: [1, 2.5, -300], codes: [] },
  { name: "valid scalar string", input: '"hello"', expected: "hello", codes: [] },
  {
    name: "valid with surrounding whitespace",
    input: '\n\n  {"ok": true}  \n',
    expected: { ok: true },
  },
  { name: "byte-order mark", input: '\uFEFF{"a":1}', expected: { a: 1 }, codes: ["bom"] },

  // ---- Markdown fences and prose ------------------------------------------
  {
    name: "json fence",
    input: '```json\n{"name": "Ada", "age": 36}\n```',
    expected: { name: "Ada", age: 36 },
    codes: ["extracted_from_fence"],
  },
  {
    name: "fence with prose before and after",
    input:
      'Sure! Here is the JSON you asked for:\n\n```json\n{\n  "city": "Pune",\n  "population": 7400000\n}\n```\n\nLet me know if you need anything else.',
    expected: { city: "Pune", population: 7400000 },
    codes: ["extracted_from_fence"],
  },
  {
    name: "fence without language tag",
    input: '```\n[{"id": 1}, {"id": 2}]\n```',
    expected: [{ id: 1 }, { id: 2 }],
    codes: ["extracted_from_fence"],
  },
  {
    name: "fence tagged JSON uppercase with trailing comma",
    input: '```JSON\n{"a": 1,}\n```',
    expected: { a: 1 },
    codes: ["extracted_from_fence", "trailing_comma"],
  },
  {
    name: "picks the json fence over a python fence",
    input: '```python\nprint({"x": 1})\n```\nOutput:\n```json\n{"x": 1}\n```',
    expected: { x: 1 },
    codes: ["extracted_from_fence"],
  },
  {
    name: "unclosed fence (truncated response)",
    input: '```json\n{"items": ["a", "b"',
    expected: { items: ["a", "b"] },
    codes: ["extracted_from_fence", "truncated_container"],
    complete: false,
  },
  {
    name: "tilde fence",
    input: '~~~json\n{"t": 1}\n~~~',
    expected: { t: 1 },
    codes: ["extracted_from_fence"],
  },
  {
    name: "prose before bare object",
    input: 'The extracted entity is: {"type": "person", "name": "Ravi"}',
    expected: { type: "person", name: "Ravi" },
    codes: ["extracted_from_text"],
  },
  {
    name: "prose around object",
    input:
      'Based on the text, I found:\n{"sentiment": "positive", "score": 0.92}\nThe score reflects strong praise.',
    expected: { sentiment: "positive", score: 0.92 },
    codes: ["extracted_from_text"],
  },
  {
    name: "footnote bracket before the real object",
    input: 'As noted in [1], the result is {"answer": 42, "units": "km"}.',
    expected: { answer: 42, units: "km" },
    codes: ["extracted_from_text"],
  },
  {
    name: "array of objects in prose",
    input: 'Here you go: [{"q": "2+2", "a": 4}, {"q": "3*3", "a": 9}] Hope this helps!',
    expected: [
      { q: "2+2", a: 4 },
      { q: "3*3", a: 9 },
    ],
    codes: ["extracted_from_text"],
  },
  {
    name: "text after a top-level value",
    input: '{"done": true}\n\nNote: I set done to true because the task finished.',
    expected: { done: true },
    codes: ["trailing_text"],
  },

  // ---- Commas ---------------------------------------------------------------
  {
    name: "trailing comma in object",
    input: '{"a": 1, "b": 2,}',
    expected: { a: 1, b: 2 },
    codes: ["trailing_comma"],
  },
  {
    name: "trailing comma in array",
    input: "[1, 2, 3,]",
    expected: [1, 2, 3],
    codes: ["trailing_comma"],
  },
  {
    name: "trailing commas nested and multiline",
    input: '{\n  "tags": [\n    "x",\n    "y",\n  ],\n  "meta": {"k": 1,},\n}',
    expected: { tags: ["x", "y"], meta: { k: 1 } },
    codes: ["trailing_comma"],
  },
  { name: "double comma", input: "[1,, 2]", expected: [1, 2], codes: ["extra_comma"] },
  { name: "leading comma", input: '{, "a": 1}', expected: { a: 1 }, codes: ["extra_comma"] },
  {
    name: "missing commas between properties on new lines",
    input: '{\n  "first": "Ada"\n  "last": "Lovelace"\n  "born": 1815\n}',
    expected: { first: "Ada", last: "Lovelace", born: 1815 },
    codes: ["missing_comma"],
  },
  {
    name: "missing commas between array objects",
    input: '[{"id": 1} {"id": 2}\n{"id": 3}]',
    expected: [{ id: 1 }, { id: 2 }, { id: 3 }],
    codes: ["missing_comma"],
  },
  {
    name: "missing commas between numbers",
    input: "[1 2 3]",
    expected: [1, 2, 3],
    codes: ["missing_comma"],
  },

  // ---- Quotes ---------------------------------------------------------------
  {
    name: "single-quoted keys and values",
    input: "{'name': 'Bob', 'role': 'admin'}",
    expected: { name: "Bob", role: "admin" },
    codes: ["single_quotes"],
  },
  {
    name: "single-quoted string with apostrophe",
    input: "{'quote': 'it's fine', 'n': 1}",
    expected: { quote: "it's fine", n: 1 },
    codes: ["single_quotes", "unescaped_quote"],
  },
  {
    name: "single quotes with escaped apostrophe",
    input: "{'q': 'don\\'t'}",
    expected: { q: "don't" },
    codes: ["single_quotes"],
  },
  {
    name: "double quote inside single-quoted string",
    input: "{'html': '<a href=\"/x\">x</a>'}",
    expected: { html: '<a href="/x">x</a>' },
    codes: ["single_quotes"],
  },
  {
    name: "smart double quotes",
    input: "{“title”: “Hello”, “count”: 2}",
    expected: { title: "Hello", count: 2 },
    codes: ["smart_quotes"],
  },
  {
    name: "smart single quotes",
    input: "{‘a’: ‘b’}",
    expected: { a: "b" },
    codes: ["smart_quotes"],
  },
  {
    name: "smart quotes inside a normal string are kept",
    input: '{"text": "She said “hi”"}',
    expected: { text: "She said “hi”" },
    codes: [],
  },
  {
    name: "mixed straight open, smart close",
    input: '{“k”: "v"}',
    expected: { k: "v" },
    codes: ["smart_quotes"],
  },
  {
    name: "backtick strings",
    input: "{`sql`: `SELECT 1`}",
    expected: { sql: "SELECT 1" },
    codes: ["backtick_quotes"],
  },
  {
    name: "unescaped inner double quotes",
    input: '{"quote": "He said "hello" and left", "n": 1}',
    expected: { quote: 'He said "hello" and left', n: 1 },
    codes: ["unescaped_quote"],
  },
  {
    name: "unescaped inner quote followed by comma in prose",
    input: '{"msg": "Use "foo", then "bar" to start", "ok": true}',
    expected: { msg: 'Use "foo", then "bar" to start', ok: true },
    codes: ["unescaped_quote"],
  },

  // ---- Keys -----------------------------------------------------------------
  {
    name: "unquoted keys",
    input: '{name: "Ada", age: 36, is_admin: false}',
    expected: { name: "Ada", age: 36, is_admin: false },
    codes: ["unquoted_key"],
  },
  {
    name: "unquoted keys with dashes and dollar",
    input: '{first-name: "A", $id: 7}',
    expected: { "first-name": "A", $id: 7 },
    codes: ["unquoted_key"],
  },
  {
    name: "numeric unquoted key",
    input: '{1: "one", 2: "two"}',
    expected: { 1: "one", 2: "two" },
    codes: ["unquoted_key"],
  },
  {
    name: "missing colon",
    input: '{"a" 1, "b" "x"}',
    expected: { a: 1, b: "x" },
    codes: ["missing_colon"],
  },
  {
    name: "key without value",
    input: '{"a", "b": 2}',
    expected: { b: 2 },
    codes: ["dropped_incomplete"],
  },

  // ---- Comments -------------------------------------------------------------
  {
    name: "line comments",
    input: '{\n  // the user id\n  "id": 5, // primary key\n  "name": "x"\n}',
    expected: { id: 5, name: "x" },
    codes: ["comment"],
  },
  {
    name: "block comments",
    input: '{"a": /* inline */ 1, /* before key */ "b": 2}',
    expected: { a: 1, b: 2 },
    codes: ["comment"],
  },
  {
    name: "hash comments",
    input: '{\n  "a": 1, # first\n  "b": 2\n}',
    expected: { a: 1, b: 2 },
    codes: ["comment"],
  },
  {
    name: "url inside string is not a comment",
    input: '{"u": "https://example.com/a"}',
    expected: { u: "https://example.com/a" },
    codes: [],
  },

  // ---- Literals -------------------------------------------------------------
  {
    name: "python literals",
    input: "{'ok': True, 'err': None, 'retry': False}",
    expected: { ok: true, err: null, retry: false },
    codes: ["python_literal", "single_quotes"],
  },
  {
    name: "python dict printed by a model",
    input: "{'scores': [0.1, 0.9], 'label': 'spam', 'reviewed': False}",
    expected: { scores: [0.1, 0.9], label: "spam", reviewed: false },
    codes: ["python_literal"],
  },
  {
    name: "undefined",
    input: '{"a": undefined}',
    expected: { a: null },
    codes: ["undefined_literal"],
  },
  { name: "NaN", input: '{"score": NaN}', expected: { score: null }, codes: ["nan_infinity"] },
  {
    name: "Infinity and -Infinity",
    input: "[Infinity, -Infinity, +Infinity]",
    expected: [null, null, null],
    codes: ["nan_infinity"],
  },
  {
    name: "uppercase literals",
    input: "[TRUE, FALSE, NULL]",
    expected: [true, false, null],
    codes: ["literal_case"],
  },
  {
    name: "None inside prose value stays a string",
    input: '{"answer": None of the above}',
    expected: { answer: "None of the above" },
    codes: ["unquoted_string"],
  },

  // ---- Numbers --------------------------------------------------------------
  { name: "leading plus", input: '{"n": +5}', expected: { n: 5 }, codes: ["number_format"] },
  { name: "leading dot", input: '{"n": .5}', expected: { n: 0.5 }, codes: ["number_format"] },
  { name: "trailing dot", input: '{"n": 5.}', expected: { n: 5 }, codes: ["number_format"] },
  { name: "leading zeros", input: '{"zip": 007}', expected: { zip: 7 }, codes: ["number_format"] },
  {
    name: "hex number",
    input: '{"color": 0xFF}',
    expected: { color: 255 },
    codes: ["number_format"],
  },
  {
    name: "number with unit becomes string",
    input: '{"width": 10px}',
    expected: { width: "10px" },
    codes: ["unquoted_string"],
  },
  {
    name: "huge exponent becomes null",
    input: "[1e999]",
    expected: [null],
    codes: ["nan_infinity"],
  },

  // ---- Unquoted values ------------------------------------------------------
  {
    name: "unquoted string values",
    input: "{status: active, plan: pro}",
    expected: { status: "active", plan: "pro" },
    codes: ["unquoted_key", "unquoted_string"],
  },
  {
    name: "unquoted multi-word value up to the newline",
    input: '{\n  "title": Getting started guide\n  "draft": true\n}',
    expected: { title: "Getting started guide", draft: true },
    codes: ["unquoted_string", "missing_comma"],
  },

  // ---- Strings: escapes and control characters ------------------------------
  {
    name: "raw newline inside string",
    input: '{"poem": "roses are red\nviolets are blue"}',
    expected: { poem: "roses are red\nviolets are blue" },
    codes: ["control_character"],
  },
  {
    name: "raw tab inside string",
    input: '{"t": "a\tb"}',
    expected: { t: "a\tb" },
    codes: ["control_character"],
  },
  {
    name: "invalid escape (Windows path)",
    input: '{"path": "C:\\Users\\me\\docs\\x.txt"}',
    expected: { path: "C:\\Users\\me\\docs\\x.txt" },
  },
  {
    name: "invalid escape letter",
    input: '{"re": "\\d+"}',
    expected: { re: "\\d+" },
    codes: ["invalid_escape"],
  },
  { name: "unicode escape", input: '{"e": "caf\\u00e9"}', expected: { e: "café" }, codes: [] },

  // ---- Truncation (max_tokens hit mid-output) --------------------------------
  {
    name: "truncated inside string value",
    input: '{"summary": "The meeting covered budget and hiring',
    expected: { summary: "The meeting covered budget and hiring" },
    codes: ["truncated_string", "truncated_container"],
    complete: false,
  },
  {
    name: "truncated after key",
    input: '{"a": 1, "b":',
    expected: { a: 1 },
    codes: ["dropped_incomplete"],
    complete: false,
  },
  {
    name: "truncated inside key",
    input: '{"a": 1, "lon',
    expected: { a: 1 },
    codes: ["dropped_incomplete"],
    complete: false,
  },
  {
    name: "truncated after comma",
    input: '{"items": [1, 2, 3,',
    expected: { items: [1, 2, 3] },
    codes: ["truncated_container"],
    complete: false,
  },
  {
    name: "truncated deep nesting",
    input: '{"a": {"b": {"c": [1, {"d": "x',
    expected: { a: { b: { c: [1, { d: "x" }] } } },
    codes: ["truncated_string", "truncated_container"],
    complete: false,
  },
  {
    name: "truncated literal true",
    input: '{"done": tr',
    expected: { done: true },
    codes: ["truncated_literal"],
    complete: false,
  },
  {
    name: "truncated literal null",
    input: "[1, nu",
    expected: [1, null],
    codes: ["truncated_literal"],
    complete: false,
  },
  {
    name: "truncated number with dot",
    input: '{"price": 12.',
    expected: { price: 12 },
    complete: false,
  },
  {
    name: "truncated in unicode escape",
    input: '{"s": "ab\\u00',
    expected: { s: "ab" },
    complete: false,
  },
  {
    name: "truncated list of records",
    input:
      '[\n  {"id": 1, "name": "alpha", "tags": ["x"]},\n  {"id": 2, "name": "beta", "tags": ["y", "z"]},\n  {"id": 3, "name": "gam',
    expected: [
      { id: 1, name: "alpha", tags: ["x"] },
      { id: 2, name: "beta", tags: ["y", "z"] },
      { id: 3, name: "gam" },
    ],
    complete: false,
  },
  {
    name: "truncated escaped backslash at end",
    input: '{"s": "abc\\',
    expected: { s: "abc" },
    complete: false,
  },

  // ---- Brackets ---------------------------------------------------------------
  {
    name: "mismatched closing bracket",
    input: '{"a": [1, 2}',
    expected: { a: [1, 2] },
    codes: ["mismatched_bracket"],
  },

  // ---- Combined, realistic --------------------------------------------------
  {
    name: "kitchen sink",
    input: `Sure, here's the extracted data:

\`\`\`json
{
  // extracted fields
  name: 'Priya Sharma',
  "email": "priya@example.com",
  'verified': True,
  "score": NaN,
  "tags": ['vip', "early-adopter",],
  "notes": None,
}
\`\`\``,
    expected: {
      name: "Priya Sharma",
      email: "priya@example.com",
      verified: true,
      score: null,
      tags: ["vip", "early-adopter"],
      notes: null,
    },
    codes: [
      "extracted_from_fence",
      "comment",
      "unquoted_key",
      "single_quotes",
      "python_literal",
      "nan_infinity",
      "trailing_comma",
    ],
  },
  {
    name: "tool-call style arguments truncated",
    input: '{"location": "Bengaluru", "unit": "celsius", "days": 3, "include": ["humidity", "wind',
    expected: { location: "Bengaluru", unit: "celsius", days: 3, include: ["humidity", "wind"] },
    complete: false,
  },
  {
    name: "classification output with explanation after",
    input: '{"label": "bug", "confidence": 0.87}\n\nExplanation: the user reports a crash.',
    expected: { label: "bug", confidence: 0.87 },
    codes: ["trailing_text"],
  },
  {
    name: "JS object literal with mixed issues",
    input: "{id: 1, title: 'Fix login', done: false, assignee: undefined, estimate: .5,}",
    expected: { id: 1, title: "Fix login", done: false, assignee: null, estimate: 0.5 },
    codes: [
      "unquoted_key",
      "single_quotes",
      "undefined_literal",
      "number_format",
      "trailing_comma",
    ],
  },
  {
    name: "nested arrays with trailing commas and comments",
    input: "[\n  [1, 2,], // row 1\n  [3, 4,], // row 2\n]",
    expected: [
      [1, 2],
      [3, 4],
    ],
    codes: ["trailing_comma", "comment"],
  },
  {
    name: "unicode content",
    input: "{'greeting': 'नमस्ते', 'emoji': '🚀',}",
    expected: { greeting: "नमस्ते", emoji: "🚀" },
  },
  {
    name: "empty object and array",
    input: "Result: {} and []",
    expected: {},
    codes: ["extracted_from_text"],
  },
  {
    name: "__proto__ key stays an own property",
    input: '{"__proto__": {"polluted": true}, "a": 1,}',
    expected: JSON.parse('{"__proto__": {"polluted": true}, "a": 1}'),
  },
];

/** Inputs that must be rejected with JsonRepairError. */
export const UNREPAIRABLE: { name: string; input: string }[] = [
  { name: "empty string", input: "" },
  { name: "only whitespace", input: "   \n  " },
  { name: "plain prose", input: "I could not find any data in the document." },
  { name: "unexpected character in object", input: '{"a": 1 @}' },
  { name: "fence with no json", input: "```\nnothing here\n```" },
];
