/** Thrown when the input cannot be turned into a JSON value. */
export class JsonRepairError extends Error {
  override readonly name = "JsonRepairError";
  /** Character offset (in the text that was parsed) where repair gave up, if known. */
  readonly position: number | undefined;

  constructor(message: string, position?: number) {
    super(position === undefined ? message : `${message} (at position ${position})`);
    this.position = position;
  }
}

/** A single validation problem, addressed by a JSON Pointer (`""` is the root). */
export interface ValidationIssue {
  /** JSON Pointer to the offending value, e.g. `/items/0/price`. `""` means the root. */
  path: string;
  /** Human-readable description of the problem. */
  message: string;
  /** Schema keyword that failed (JSON Schema) or the issue code (Zod), when available. */
  keyword?: string;
}

/** Formats issues as one line each: `/items/0/price: must be number`. */
export function formatIssues(issues: readonly ValidationIssue[]): string {
  return issues.map((i) => `${i.path === "" ? "(root)" : i.path}: ${i.message}`).join("\n");
}

/** Thrown by `parseWithSchemaOrThrow` when the value does not match the schema. */
export class SchemaValidationError extends Error {
  override readonly name = "SchemaValidationError";
  readonly issues: ValidationIssue[];
  readonly value: unknown;

  constructor(issues: ValidationIssue[], value: unknown) {
    super(`JSON does not match the schema:\n${formatIssues(issues)}`);
    this.issues = issues;
    this.value = value;
  }
}
