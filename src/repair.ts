import { JsonRepairError } from "./errors.js";

/** Machine-readable identifier for each kind of repair. */
export type RepairCode =
  | "bom"
  | "extracted_from_fence"
  | "extracted_from_text"
  | "trailing_text"
  | "comment"
  | "trailing_comma"
  | "extra_comma"
  | "missing_comma"
  | "missing_colon"
  | "single_quotes"
  | "smart_quotes"
  | "backtick_quotes"
  | "unquoted_key"
  | "unquoted_string"
  | "python_literal"
  | "literal_case"
  | "undefined_literal"
  | "nan_infinity"
  | "number_format"
  | "invalid_escape"
  | "control_character"
  | "unescaped_quote"
  | "mismatched_bracket"
  | "truncated_string"
  | "truncated_container"
  | "truncated_literal"
  | "dropped_incomplete";

const MESSAGES: Record<RepairCode, string> = {
  bom: "removed byte-order mark",
  extracted_from_fence: "extracted JSON from a markdown code fence",
  extracted_from_text: "extracted JSON from surrounding text",
  trailing_text: "ignored text after the JSON value",
  comment: "removed comments",
  trailing_comma: "removed trailing commas",
  extra_comma: "removed extra commas",
  missing_comma: "inserted missing commas",
  missing_colon: "inserted missing colons",
  single_quotes: "converted single-quoted strings to double quotes",
  smart_quotes: "converted smart (curly) quotes to straight quotes",
  backtick_quotes: "converted backtick-quoted strings to double quotes",
  unquoted_key: "quoted unquoted keys",
  unquoted_string: "quoted unquoted string values",
  python_literal: "converted Python literals (True/False/None)",
  literal_case: "normalized non-standard literals (TRUE, NULL, nil, ...)",
  undefined_literal: "converted undefined to null",
  nan_infinity: "converted NaN/Infinity to null",
  number_format: "normalized non-standard numbers",
  invalid_escape: "fixed invalid escape sequences",
  control_character: "escaped raw control characters inside strings",
  unescaped_quote: "escaped unescaped quotes inside strings",
  mismatched_bracket: "fixed mismatched closing brackets",
  truncated_string: "closed an unterminated string",
  truncated_container: "closed unterminated objects/arrays",
  truncated_literal: "completed a truncated literal",
  dropped_incomplete: "dropped an incomplete trailing property or value",
};

/** Repair codes that indicate the input was cut off. */
export const TRUNCATION_CODES: ReadonlySet<RepairCode> = new Set<RepairCode>([
  "truncated_string",
  "truncated_container",
  "truncated_literal",
  "dropped_incomplete",
]);

export interface RepairDetail {
  code: RepairCode;
  message: string;
  /** Offset in the parsed text (after extraction) where the repair happened. */
  position: number;
}

export interface RepairResult<T = unknown> {
  /** The parsed value. */
  value: T;
  /** Human-readable, de-duplicated list of what was fixed. Empty if the input was valid JSON. */
  repairs: string[];
  /** Every individual repair with its code and position. */
  details: RepairDetail[];
  /** The repaired value serialized as standard JSON. */
  json: string;
  /** `false` if the input looked truncated (strings/containers had to be closed). */
  complete: boolean;
}

export interface RepairOptions {
  /** Maximum input length in characters. Default 10,000,000. */
  maxLength?: number;
  /** Maximum nesting depth. Default 512. */
  maxDepth?: number;
  /** Look for JSON inside markdown fences / surrounding prose. Default `true`. */
  extract?: boolean;
}

interface ParserOptions {
  maxDepth: number;
  /** Partial (streaming) mode: drop incomplete literals instead of completing them. */
  partial: boolean;
}

const DEFAULT_MAX_LENGTH = 10_000_000;

const MISSING: unique symbol = Symbol("missing");
type Parsed = unknown | typeof MISSING;

function nullProto<T extends object>(o: T): T {
  return Object.assign(Object.create(null) as T, o);
}

const QUOTE_CLOSERS: Record<string, string> = nullProto({
  '"': '"',
  "'": "'",
  "“": '”"', // “ closes with ” or "
  "”": '”"', // ” used on both sides
  "‘": "’'", // ‘ closes with ’ or '
  "’": "’'",
  "`": "`",
});

const WORD_START = /[A-Za-z_$]/;
const WORD_CHAR = /[A-Za-z0-9_$]/;
const DIGIT = /[0-9]/;
const NUMBER_RE = /[+-]?(?:0[xX][0-9a-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d*)?|\.\d+(?:[eE][+-]?\d*)?)/y;

const LITERALS: Record<string, { value: unknown; code?: RepairCode }> = nullProto({
  true: { value: true },
  false: { value: false },
  null: { value: null },
  True: { value: true, code: "python_literal" },
  False: { value: false, code: "python_literal" },
  None: { value: null, code: "python_literal" },
  TRUE: { value: true, code: "literal_case" },
  FALSE: { value: false, code: "literal_case" },
  NULL: { value: null, code: "literal_case" },
  Null: { value: null, code: "literal_case" },
  nil: { value: null, code: "literal_case" },
  undefined: { value: null, code: "undefined_literal" },
  NaN: { value: null, code: "nan_infinity" },
  Infinity: { value: null, code: "nan_infinity" },
});
/** Literals that a truncated word may be completed to. */
const COMPLETABLE = ["true", "false", "null", "True", "False", "None"];

function isWs(c: string | undefined): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\u00a0" || c === "\ufeff";
}

function setProperty(obj: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") {
    // Never let untrusted input change an object's prototype.
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    obj[key] = value;
  }
}

/** Lenient recursive-descent parser that records every repair it makes. */
export class LenientParser {
  i = 0;
  private depth = 0;
  private lastStringTruncated = false;
  readonly details: RepairDetail[] = [];
  private readonly n: number;

  constructor(
    private readonly s: string,
    private readonly opts: ParserOptions,
  ) {
    this.n = s.length;
  }

  log(code: RepairCode, position = this.i): void {
    this.details.push({ code, message: MESSAGES[code], position });
  }

  private fail(message: string): never {
    throw new JsonRepairError(message, this.i);
  }

  private unexpected(): never {
    const c = this.s[this.i];
    this.fail(
      c === undefined ? "Unexpected end of input" : `Unexpected character ${JSON.stringify(c)}`,
    );
  }

  /** Parses a complete document: one value, optionally followed by ignorable text. */
  parseDocument(): unknown {
    const v = this.parseValue();
    if (v === MISSING) {
      if (this.i >= this.n) this.fail("No JSON value found");
      this.unexpected();
    }
    this.skipWs();
    if (this.i < this.n) this.log("trailing_text");
    return v;
  }

  skipWs(): void {
    const s = this.s;
    for (;;) {
      const c = s[this.i];
      if (c === undefined) return;
      if (isWs(c)) {
        this.i++;
      } else if (c === "/" && s[this.i + 1] === "/") {
        this.log("comment");
        while (this.i < this.n && s[this.i] !== "\n") this.i++;
      } else if (c === "/" && s[this.i + 1] === "*") {
        this.log("comment");
        const end = s.indexOf("*/", this.i + 2);
        this.i = end < 0 ? this.n : end + 2;
      } else if (c === "#") {
        this.log("comment");
        while (this.i < this.n && s[this.i] !== "\n") this.i++;
      } else {
        return;
      }
    }
  }

  parseValue(): Parsed {
    this.skipWs();
    const c = this.s[this.i];
    if (c === undefined) return MISSING;
    if (c === "{") return this.parseObject();
    if (c === "[") return this.parseArray();
    if (c in QUOTE_CLOSERS) return this.parseString();
    if (c === "-" || c === "+" || c === "." || DIGIT.test(c)) return this.parseNumber();
    if (WORD_START.test(c)) return this.parseWord();
    return MISSING;
  }

  private enter(): void {
    if (++this.depth > this.opts.maxDepth)
      this.fail(`Maximum nesting depth ${this.opts.maxDepth} exceeded`);
  }

  private isValueStart(c: string | undefined): boolean {
    if (c === undefined) return false;
    return (
      c === "{" ||
      c === "[" ||
      c in QUOTE_CLOSERS ||
      c === "-" ||
      c === "+" ||
      c === "." ||
      DIGIT.test(c) ||
      WORD_START.test(c)
    );
  }

  private parseObject(): Record<string, unknown> {
    const s = this.s;
    this.enter();
    this.i++; // {
    const obj: Record<string, unknown> = {};
    for (;;) {
      this.skipWs();
      const c = s[this.i];
      if (c === undefined) {
        this.log("truncated_container");
        break;
      }
      if (c === "}") {
        this.i++;
        break;
      }
      if (c === "]") {
        this.log("mismatched_bracket");
        this.i++;
        break;
      }
      if (c === ",") {
        this.log("extra_comma");
        this.i++;
        continue;
      }
      // Key
      let key: string;
      if (c in QUOTE_CLOSERS) {
        const k = this.parseString(true);
        if (this.lastStringTruncated) {
          this.log("dropped_incomplete");
          this.log("truncated_container");
          break;
        }
        key = k;
      } else if (c !== ":" && !isWs(c) && !",{}[]".includes(c)) {
        const start = this.i;
        while (this.i < this.n && !isWs(s[this.i]) && !":,{}[]\"'".includes(s[this.i] as string)) {
          this.i++;
        }
        key = s.slice(start, this.i);
        this.log("unquoted_key", start);
      } else {
        this.unexpected();
      }
      this.skipWs();
      if (this.i >= this.n) {
        this.log("dropped_incomplete");
        this.log("truncated_container");
        break;
      }
      if (s[this.i] === ":") {
        this.i++;
      } else if (this.isValueStart(s[this.i])) {
        this.log("missing_colon");
      } else {
        // `{"a", ...}` or `{"a"}`: a key with no value.
        this.log("dropped_incomplete");
        continue;
      }
      const v = this.parseValue();
      if (v === MISSING) {
        if (this.i >= this.n) {
          this.log("dropped_incomplete");
          this.log("truncated_container");
          break;
        }
        const nc = s[this.i];
        if (nc === "," || nc === "}") {
          this.log("dropped_incomplete");
          continue;
        }
        this.unexpected();
      }
      setProperty(obj, key, v);
      if (!this.afterElement("}")) this.unexpected();
    }
    this.depth--;
    return obj;
  }

  private parseArray(): unknown[] {
    const s = this.s;
    this.enter();
    this.i++; // [
    const arr: unknown[] = [];
    for (;;) {
      this.skipWs();
      const c = s[this.i];
      if (c === undefined) {
        this.log("truncated_container");
        break;
      }
      if (c === "]") {
        this.i++;
        break;
      }
      if (c === "}") {
        this.log("mismatched_bracket");
        this.i++;
        break;
      }
      if (c === ",") {
        this.log("extra_comma");
        this.i++;
        continue;
      }
      const v = this.parseValue();
      if (v === MISSING) {
        if (this.i >= this.n) {
          this.log("dropped_incomplete");
          this.log("truncated_container");
          break;
        }
        this.unexpected();
      }
      arr.push(v);
      if (!this.afterElement("]")) this.unexpected();
    }
    this.depth--;
    return arr;
  }

  /** Handles what follows an element: a comma, the closer, EOF, or a missing comma. */
  private afterElement(closer: "}" | "]"): boolean {
    this.skipWs();
    const c = this.s[this.i];
    if (c === undefined || c === "}" || c === "]") return true;
    if (c === ",") {
      this.i++;
      this.skipWs();
      const next = this.s[this.i];
      if (next === "}" || next === "]") this.log("trailing_comma", this.i);
      return true;
    }
    if (
      closer === "}"
        ? c in QUOTE_CLOSERS || WORD_START.test(c) || DIGIT.test(c)
        : this.isValueStart(c)
    ) {
      this.log("missing_comma");
      return true;
    }
    return false;
  }

  /** Decides whether a quote at `this.i` really ends the string. */
  private isStringEnd(isKey: boolean): boolean {
    const s = this.s;
    let k = this.i + 1;
    let sawNewline = false;
    while (k < this.n && isWs(s[k])) {
      if (s[k] === "\n") sawNewline = true;
      k++;
    }
    const c = s[k];
    if (c === undefined || sawNewline) return true;
    // A key followed by whitespace and then a value: the colon is missing.
    if (isKey && k > this.i + 1 && this.isValueStart(c)) return true;
    if (c === ":") return true;
    if (c === "}" || c === "]") return true;
    if (c === "/" && (s[k + 1] === "/" || s[k + 1] === "*")) return true;
    if (c === ",") {
      if (isKey) return true;
      // Look past the comma: does a plausible next element follow?
      k++;
      while (k < this.n && isWs(s[k])) k++;
      const d = s[k];
      if (d === undefined) return true;
      if (d in QUOTE_CLOSERS || d === "{" || d === "[" || d === "}" || d === "]" || d === "-")
        return true;
      if (DIGIT.test(d)) return true;
      if (WORD_START.test(d)) {
        let e = k;
        while (e < this.n && WORD_CHAR.test(s[e] as string)) e++;
        const word = s.slice(k, e);
        if (word in LITERALS) return true;
        while (e < this.n && isWs(s[e])) e++;
        return s[e] === ":"; // unquoted key follows
      }
      return false;
    }
    return false;
  }

  parseString(isKey = false): string {
    const s = this.s;
    const open = s[this.i] as string;
    const closers = QUOTE_CLOSERS[open] as string;
    if (open === "'") this.log("single_quotes");
    else if (open === "`") this.log("backtick_quotes");
    else if (open !== '"') this.log("smart_quotes");
    this.i++;
    this.lastStringTruncated = false;
    let out = "";
    for (;;) {
      const c = s[this.i];
      if (c === undefined) {
        this.lastStringTruncated = true;
        if (!isKey) this.log("truncated_string");
        return out;
      }
      if (c === "\\") {
        const e = s[this.i + 1];
        if (e === undefined) {
          this.i++;
          continue;
        }
        switch (e) {
          case '"':
          case "\\":
          case "/":
            out += e;
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case "n":
            out += "\n";
            break;
          case "r":
            out += "\r";
            break;
          case "t":
            out += "\t";
            break;
          case "u": {
            const hex = s.slice(this.i + 2, this.i + 6);
            if (/^[0-9a-fA-F]{4}$/.test(hex)) {
              out += String.fromCharCode(Number.parseInt(hex, 16));
              this.i += 6;
              continue;
            }
            if (this.i + 6 > this.n && /^[0-9a-fA-F]*$/.test(hex)) {
              // Escape cut off by truncation: drop it.
              this.i = this.n;
              continue;
            }
            this.log("invalid_escape");
            out += "u";
            break;
          }
          case "'":
            // \' is common in single-quoted strings and harmless elsewhere.
            if (open !== "'") this.log("invalid_escape");
            out += e;
            break;
          default:
            // Keep the backslash: `\d` in a regex or `C:\Users` in a path was meant literally.
            this.log("invalid_escape");
            out += `\\${e}`;
        }
        this.i += 2;
        continue;
      }
      if (closers.includes(c)) {
        if (this.isStringEnd(isKey)) {
          this.i++;
          return out;
        }
        this.log("unescaped_quote");
        out += c;
        this.i++;
        continue;
      }
      if (c < " ") this.log("control_character");
      out += c;
      this.i++;
    }
  }

  private parseNumber(): Parsed {
    const s = this.s;
    const start = this.i;
    for (const sign of ["-", "+", ""]) {
      if (s.startsWith(`${sign}Infinity`, start)) {
        this.i += sign.length + 8;
        this.log("nan_infinity", start);
        return null;
      }
    }
    NUMBER_RE.lastIndex = start;
    const m = NUMBER_RE.exec(s);
    if (!m) {
      // A lone sign or dot.
      if (start + 1 >= this.n) {
        this.i = this.n;
        return MISSING;
      }
      this.unexpected();
    }
    let raw = m[0];
    const after = s[start + raw.length];
    if (after !== undefined && /[A-Za-z_]/.test(after) && !/^[+-]?0[xX]/.test(raw)) {
      // Something like `10px` or `3rd`: treat it as an unquoted string.
      return this.parseBareString();
    }
    this.i = start + raw.length;
    const atEof = this.i >= this.n;
    let negative = false;
    if (raw.startsWith("+")) {
      raw = raw.slice(1);
      this.log("number_format", start);
    } else if (raw.startsWith("-")) {
      negative = true;
      raw = raw.slice(1);
    }
    if (/^0[xX]/.test(raw)) {
      this.log("number_format", start);
      const v = Number.parseInt(raw.slice(2), 16);
      return negative ? -v : v;
    }
    let norm = raw;
    if (/[eE][+-]?$/.test(norm)) norm = norm.replace(/[eE][+-]?$/, "");
    if (norm.endsWith(".")) norm = norm.slice(0, -1);
    if (norm.startsWith(".")) norm = `0${norm}`;
    if (norm === "") {
      if (atEof) return MISSING;
      this.unexpected();
    }
    if (norm !== raw || /^0\d/.test(norm)) {
      // At EOF the number may just be cut off (e.g. `1.` while streaming).
      this.log(atEof ? "truncated_literal" : "number_format", start);
    }
    const v = Number(negative ? `-${norm}` : norm);
    if (!Number.isFinite(v)) {
      this.log("nan_infinity", start);
      return null;
    }
    return v;
  }

  private parseWord(): Parsed {
    const s = this.s;
    const start = this.i;
    let e = start;
    while (e < this.n && WORD_CHAR.test(s[e] as string)) e++;
    const word = s.slice(start, e);
    const lit = LITERALS[word];
    if (lit && !this.continuesAsText(e)) {
      this.i = e;
      if (lit.code) this.log(lit.code, start);
      return lit.value;
    }
    if (e >= this.n) {
      const target = COMPLETABLE.find((t) => t.startsWith(word));
      if (target) {
        this.i = e;
        if (this.opts.partial) return MISSING;
        this.log("truncated_literal", start);
        return LITERALS[target]?.value;
      }
    }
    return this.parseBareString();
  }

  /** True when the word at `e` is followed by more text on the same "value" (e.g. `None of these`). */
  private continuesAsText(e: number): boolean {
    let k = e;
    while (k < this.n && (this.s[k] === " " || this.s[k] === "\t")) k++;
    const c = this.s[k];
    return k > e && c !== undefined && WORD_START.test(c);
  }

  /** Reads an unquoted string value up to the next delimiter on the same line. */
  private parseBareString(): string {
    const s = this.s;
    const start = this.i;
    while (this.i < this.n && !",}]\n\r".includes(s[this.i] as string)) this.i++;
    const value = s.slice(start, this.i).trimEnd();
    this.log("unquoted_string", start);
    return value;
  }
}

/** Removes a leading BOM. */
function stripBom(text: string): { text: string; had: boolean } {
  return text.charCodeAt(0) === 0xfeff ? { text: text.slice(1), had: true } : { text, had: false };
}

const FENCE_RE = /(```|~~~)[ \t]*([^\n`]*)\r?\n([\s\S]*?)(?:\1|$)/g;

/** Bracket depth beyond which `spanEnd` stops tracking and treats the rest of the input as one span. */
const MAX_SPAN_DEPTH = 512;

/**
 * Returns the end (exclusive) of the bracketed span starting at `start`, or the
 * text length if it is unbalanced or nests deeper than `MAX_SPAN_DEPTH`.
 * Runs in O(end - start).
 */
function spanEnd(s: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let k = start; k < s.length; k++) {
    const c = s[k];
    if (inString) {
      if (c === "\\") k++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{" || c === "[") {
      if (++depth > MAX_SPAN_DEPTH) return s.length;
    } else if (c === "}" || c === "]") {
      if (--depth === 0) return k + 1;
    }
  }
  return s.length;
}

export interface Extraction {
  text: string;
  code?: "extracted_from_fence" | "extracted_from_text";
}

/**
 * Finds the most likely JSON payload inside LLM output:
 * a fenced code block that contains `{`/`[`, otherwise the longest
 * bracketed span in the text. Returns the input unchanged if it already
 * starts with a JSON value.
 */
export function extractJson(input: string, maxLength = DEFAULT_MAX_LENGTH): Extraction {
  if (input.length > maxLength) {
    throw new JsonRepairError(`Input is longer than maxLength (${maxLength} characters)`);
  }
  const trimmed = input.trim();
  const first = trimmed[0];
  if (first === "{" || first === "[") return { text: trimmed };

  // 1. Markdown code fences (closed or cut off).
  let fallbackFence: string | undefined;
  for (const m of input.matchAll(FENCE_RE)) {
    const lang = (m[2] ?? "").trim().toLowerCase();
    const body = (m[3] ?? "").trim();
    const b0 = body[0];
    if (b0 === "{" || b0 === "[") {
      if (lang === "" || lang.startsWith("json"))
        return { text: body, code: "extracted_from_fence" };
      fallbackFence ??= body;
    }
  }
  if (fallbackFence !== undefined) return { text: fallbackFence, code: "extracted_from_fence" };

  // 2. Longest bracketed span in the surrounding prose.
  let best: { start: number; end: number } | undefined;
  // Single linear pass: every top-level span is scanned once, then we jump past it.
  // Brackets inside a span are nested in it (so shorter) and never need their own scan.
  for (let k = 0; k < input.length; k++) {
    const c = input[k];
    if (c !== "{" && c !== "[") continue;
    const end = spanEnd(input, k);
    if (!best || end - k > best.end - best.start) best = { start: k, end };
    if (end >= input.length) break;
    k = end - 1;
  }
  if (best) return { text: input.slice(best.start, best.end), code: "extracted_from_text" };
  return { text: trimmed };
}

function summarize(details: RepairDetail[]): string[] {
  const counts = new Map<RepairCode, number>();
  for (const d of details) counts.set(d.code, (counts.get(d.code) ?? 0) + 1);
  return [...counts].map(([code, count]) =>
    count > 1 ? `${MESSAGES[code]} (x${count})` : MESSAGES[code],
  );
}

/** Repairs we accept when the whole input is a single bare scalar (no object/array anywhere). */
const SCALAR_SAFE_CODES: ReadonlySet<RepairCode> = new Set<RepairCode>([
  "python_literal",
  "literal_case",
  "undefined_literal",
  "nan_infinity",
  "number_format",
  "single_quotes",
  "smart_quotes",
  "truncated_string",
  "comment",
]);

interface InternalOptions extends RepairOptions {
  partial?: boolean;
}

/** @internal Shared implementation for `repairJson` and the streaming parser. */
export function repairInternal(text: string, options: InternalOptions = {}): RepairResult {
  if (typeof text !== "string") throw new TypeError("repairJson expects a string");
  const maxLength = options.maxLength ?? DEFAULT_MAX_LENGTH;
  if (text.length > maxLength) {
    throw new JsonRepairError(`Input is longer than maxLength (${maxLength} characters)`);
  }
  const bom = stripBom(text);
  const pre: RepairDetail[] = [];
  if (bom.had) pre.push({ code: "bom", message: MESSAGES.bom, position: 0 });

  // Fast path: already valid JSON.
  if (!options.partial) {
    try {
      const value: unknown = JSON.parse(bom.text, (_key, v: unknown) => {
        // `1e999` parses to Infinity, which JSON cannot represent.
        if (typeof v === "number" && !Number.isFinite(v)) {
          pre.push({ code: "nan_infinity", message: MESSAGES.nan_infinity, position: 0 });
          return null;
        }
        return v;
      });
      return {
        value,
        repairs: summarize(pre),
        details: pre,
        json: JSON.stringify(value),
        complete: true,
      };
    } catch {
      // fall through to repair
    }
  }

  let body = bom.text;
  let extracted = false;
  if (options.extract !== false) {
    const ex = extractJson(body, maxLength);
    body = ex.text;
    if (ex.code) {
      extracted = true;
      pre.push({ code: ex.code, message: MESSAGES[ex.code], position: 0 });
    }
  } else {
    body = body.trim();
  }
  {
    const head = body[0];
    if (!extracted && head !== "{" && head !== "[") {
      if (options.partial) throw new JsonRepairError("No JSON object or array found yet");
      // No container anywhere: only accept a bare scalar that is the whole input.
      const scalar = new LenientParser(body, { maxDepth: options.maxDepth ?? 512, partial: false });
      const v = scalar.parseValue();
      scalar.skipWs();
      if (
        v === MISSING ||
        scalar.i < body.length ||
        scalar.details.some((d) => !SCALAR_SAFE_CODES.has(d.code))
      ) {
        throw new JsonRepairError("No JSON value found in the input");
      }
      const details = [...pre, ...scalar.details];
      return {
        value: v,
        repairs: summarize(details),
        details,
        json: JSON.stringify(v),
        complete: !details.some((d) => TRUNCATION_CODES.has(d.code)),
      };
    }
  }

  const parser = new LenientParser(body, {
    maxDepth: options.maxDepth ?? 512,
    partial: options.partial ?? false,
  });
  const value = parser.parseDocument();
  const details = [...pre, ...parser.details];
  return {
    value,
    repairs: summarize(details),
    details,
    json: JSON.stringify(value),
    complete: !details.some((d) => TRUNCATION_CODES.has(d.code)),
  };
}

/**
 * Repairs and parses JSON produced by an LLM.
 *
 * Handles prose and markdown fences around the JSON, trailing/missing commas,
 * single and smart quotes, unquoted keys, comments, Python and JS literals,
 * NaN/Infinity, invalid escapes and truncated output.
 *
 * @throws {JsonRepairError} if no JSON value can be recovered.
 */
export function repairJson<T = unknown>(
  text: string,
  options: RepairOptions = {},
): RepairResult<T> {
  return repairInternal(text, options) as RepairResult<T>;
}
