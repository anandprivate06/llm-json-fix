import { repairInternal } from "./repair.js";

export interface PartialResult<T = unknown> {
  /** Best-effort value parsed so far, or `undefined` if nothing usable has arrived yet. */
  value: T | undefined;
  /** `true` once the text forms a complete JSON value (nothing had to be closed or dropped). */
  complete: boolean;
}

/**
 * Parses a possibly incomplete JSON string, as it grows during streaming.
 *
 * Unterminated strings are kept as-is (so UIs can render text as it arrives),
 * unfinished containers are closed, and a property whose key or value has not
 * fully arrived yet is left out. Never throws.
 */
export function parsePartialJson<T = unknown>(text: string): PartialResult<T> {
  try {
    const r = repairInternal(text, { partial: true });
    return { value: r.value as T, complete: r.complete };
  } catch {
    return { value: undefined, complete: false };
  }
}

/**
 * Incremental helper around `parsePartialJson`: push chunks, read the latest value.
 *
 * Each `push` re-parses the buffer (O(n) per push), which is fine for typical
 * LLM responses (tens of kilobytes). Values only move forward: if a chunk makes
 * the buffer temporarily unparsable, the previous value is kept.
 */
export class PartialJsonParser<T = unknown> {
  private buffer = "";
  private last: PartialResult<T> = { value: undefined, complete: false };

  /** Appends a chunk and returns the latest partial result. */
  push(chunk: string): PartialResult<T> {
    this.buffer += chunk;
    const r = parsePartialJson<T>(this.buffer);
    if (r.value !== undefined) this.last = r;
    return this.last;
  }

  get value(): T | undefined {
    return this.last.value;
  }

  get complete(): boolean {
    return this.last.complete;
  }

  get text(): string {
    return this.buffer;
  }
}

/**
 * Consumes an async iterable of text chunks (e.g. an SDK stream mapped to its
 * text deltas) and yields a new partial value each time it changes.
 */
export async function* streamPartialJson<T = unknown>(
  chunks: AsyncIterable<string>,
): AsyncGenerator<PartialResult<T>> {
  const parser = new PartialJsonParser<T>();
  let previous: string | undefined;
  for await (const chunk of chunks) {
    const r = parser.push(chunk);
    if (r.value === undefined) continue;
    const key = `${r.complete ? 1 : 0}${JSON.stringify(r.value)}`;
    if (key !== previous) {
      previous = key;
      yield r;
    }
  }
}
