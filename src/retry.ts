import { formatIssues, type ValidationIssue } from "./errors.js";
import {
  isZodLike,
  type ParseResult,
  parseWithSchema,
  type SchemaLike,
  type SchemaOptions,
} from "./schema.js";

/** Provider-agnostic chat message. Map it to your SDK's format inside `call`. */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AttemptInfo {
  /** 1-based attempt number. */
  attempt: number;
  /** Raw text returned by the model. */
  raw: string;
  ok: boolean;
  stage?: "parse" | "validate";
  errors: ValidationIssue[];
  repairs: string[];
}

export interface FixPromptInput {
  raw: string;
  stage: "parse" | "validate";
  errors: ValidationIssue[];
  attempt: number;
  /** JSON Schema text, when `includeSchemaInFixPrompt` is on and the schema is a JSON Schema. */
  schemaText?: string;
}

export interface WithRetryOptions<T> extends SchemaOptions {
  /** Calls your LLM with the conversation so far and resolves to its text output. */
  call: (messages: ChatMessage[], info: { attempt: number }) => Promise<string>;
  /** The initial conversation. */
  messages: ChatMessage[];
  /** JSON Schema or Zod schema. Omit to only require valid (repairable) JSON. */
  schema?: SchemaLike<T>;
  /** Total number of LLM calls allowed, including the first. Default 3. */
  maxAttempts?: number;
  /** Include the JSON Schema in the fix-up prompt. Default `true` (ignored for Zod schemas). */
  includeSchemaInFixPrompt?: boolean;
  /** Override the fix-up message sent after a failed attempt. */
  buildFixPrompt?: (input: FixPromptInput) => string;
  /** Called after every attempt (useful for logging/metrics). */
  onAttempt?: (info: AttemptInfo) => void;
}

export interface WithRetryResult<T> {
  value: T;
  attempts: number;
  raw: string;
  repairs: string[];
  history: AttemptInfo[];
}

/** Thrown when every attempt failed. `attempts` holds what each attempt returned and why it failed. */
export class RetryExhaustedError extends Error {
  override readonly name = "RetryExhaustedError";
  readonly attempts: AttemptInfo[];
  readonly lastErrors: ValidationIssue[];

  constructor(attempts: AttemptInfo[]) {
    const last = attempts[attempts.length - 1];
    const lastErrors = last?.errors ?? [];
    super(
      `No valid JSON after ${attempts.length} attempt(s). Last errors:\n${formatIssues(lastErrors)}`,
    );
    this.attempts = attempts;
    this.lastErrors = lastErrors;
  }
}

/** The default fix-up prompt. Exported so you can wrap or extend it. */
export function defaultFixPrompt(input: FixPromptInput): string {
  const lines: string[] = [];
  lines.push(
    input.stage === "parse"
      ? "Your previous reply could not be parsed as JSON."
      : "Your previous reply was JSON, but it does not match the required schema.",
  );
  lines.push("", "Fix these errors:");
  for (const e of input.errors) lines.push(`- ${e.path === "" ? "(root)" : e.path}: ${e.message}`);
  if (input.schemaText) {
    lines.push("", "The JSON must match this JSON Schema:", "```json", input.schemaText, "```");
  }
  lines.push(
    "",
    "Reply with only the corrected JSON value. No markdown code fences, no comments, no explanation.",
  );
  return lines.join("\n");
}

/**
 * Calls an LLM, repairs and validates its JSON, and on failure re-prompts it
 * with the exact errors until it succeeds or `maxAttempts` is reached.
 *
 * Errors thrown by `call` (network, rate limits) are not retried here; they propagate.
 */
export async function withRetry<T = unknown>(
  options: WithRetryOptions<T>,
): Promise<WithRetryResult<T>> {
  const maxAttempts = options.maxAttempts ?? 3;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError("maxAttempts must be a positive integer");
  }
  const schema = options.schema ?? true; // `true` accepts any JSON value
  const schemaText =
    options.includeSchemaInFixPrompt !== false &&
    options.schema !== undefined &&
    !isZodLike(options.schema)
      ? JSON.stringify(options.schema, null, 2)
      : undefined;
  const build = options.buildFixPrompt ?? defaultFixPrompt;
  const messages: ChatMessage[] = [...options.messages];
  const history: AttemptInfo[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const raw = await options.call([...messages], { attempt });
    if (typeof raw !== "string") throw new TypeError("withRetry: `call` must resolve to a string");
    const result: ParseResult<T> = parseWithSchema<T>(raw, schema as SchemaLike<T>, options);
    const info: AttemptInfo = result.ok
      ? { attempt, raw, ok: true, errors: [], repairs: result.repairs }
      : {
          attempt,
          raw,
          ok: false,
          stage: result.stage,
          errors: result.errors,
          repairs: result.repairs,
        };
    history.push(info);
    options.onAttempt?.(info);
    if (result.ok)
      return { value: result.value, attempts: attempt, raw, repairs: result.repairs, history };
    if (attempt < maxAttempts) {
      messages.push({ role: "assistant", content: raw });
      messages.push({
        role: "user",
        content: build({
          raw,
          stage: result.stage,
          errors: result.errors,
          attempt,
          ...(schemaText ? { schemaText } : {}),
        }),
      });
    }
  }
  throw new RetryExhaustedError(history);
}
