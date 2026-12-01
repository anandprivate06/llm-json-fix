# Good first issues

Each item is small, self-contained and has a clear definition of done. Comment on the matching
GitHub issue (or open one with this text) before you start so work is not duplicated.

## 1. Add 10 new real-world fixtures

**Context:** The fixture table drives the parser's quality.
**Do:** Add 10 cases to `tests/fixtures/cases.ts` from outputs you have actually seen (anonymized):
for example tool-call arguments, CSV-like arrays, YAML-ish replies.
**Done when:** `npm test` passes and each case lists the expected repair `codes`.

## 2. `strict` option to forbid selected repairs

**Context:** Some users want to accept trailing commas but reject `unquoted_string` (a guess).
**Do:** Add `forbid?: RepairCode[]` to `RepairOptions`; throw `JsonRepairError` naming the code
when a forbidden repair happens. Files: `src/repair.ts`, `tests/repair.test.ts`, README.
**Done when:** tests cover a forbidden and an allowed code.

## 3. Standard Schema support

**Context:** Valibot, ArkType and Zod implement the `~standard` interface.
**Do:** In `src/schema.ts`, detect `schema["~standard"].validate` and map its issues
(`path` may contain `{ key }` objects) to `ValidationIssue`. Synchronous results only; throw a
clear error for async validators.
**Done when:** a test using a hand-written Standard Schema object passes (no new dependency).

## 4. `extractAll(text)`

**Context:** Some replies contain several JSON blocks.
**Do:** Export `extractAll` from `src/repair.ts` returning every fenced block / top-level span in
order. Must stay linear-time.
**Done when:** tests cover fences + prose and a 200 KB performance case.

## 5. Python tuple and set literals

**Context:** Models printing Python sometimes emit `(1, 2)`.
**Do:** In `LenientParser.parseValue`, treat `(` ... `)` as an array, logging a new code
`python_tuple`.
**Done when:** fixtures for `{"pt": (1, 2)}` and nested tuples pass.

## 6. String concatenation

**Context:** JS-style output like `"abc" + "def"`.
**Do:** After a string value, if the next non-space char is `+` followed by a string, join them
(new code `string_concat`).
**Done when:** fixtures in objects and arrays pass.

## 7. `--quiet` / `--json-errors` for the CLI

**Context:** Scripts want machine-readable errors.
**Do:** In `src/cli-main.ts`, add `--json-errors` printing `{"stage": ..., "errors": [...]}` to
stderr on failure.
**Done when:** `tests/cli.test.ts` covers parse and schema failures.

## 8. Show the repaired JSON with `--diff`

**Context:** Users want to see what changed.
**Do:** Print each `details` entry with a 20-character excerpt around `position`.
**Done when:** CLI test asserts the excerpt for a trailing-comma repair.

## 9. Double-encoded JSON

**Context:** Some models return a JSON string containing JSON (`"{\"a\":1}"`).
**Do:** Add option `decodeNested?: boolean` that parses a top-level string value that itself
starts with `{` or `[`. Log `double_encoded`.
**Done when:** fixture and option test pass; default behaviour unchanged.

## 10. Benchmarks script

**Context:** We want to track performance without making claims we cannot back up.
**Do:** Add `scripts/bench.ts` (run with `node --experimental-strip-types` or `tsx`) that times
`repairJson` on generated inputs of 10 KB, 1 MB and 10 MB and prints results. Do not add numbers
to the README.
**Done when:** the script runs locally and is documented in CONTRIBUTING.

## 11. `withRetry` abort support

**Context:** Long retries should be cancellable.
**Do:** Accept `signal?: AbortSignal` in `WithRetryOptions`, pass it to `call` via the `info`
argument, and stop before the next attempt if aborted.
**Done when:** a test aborts between attempts and receives an `AbortError`.

## 12. Example for the official SDKs

**Context:** Users ask how to wire `withRetry` to OpenAI, Anthropic and Gemini SDKs.
**Do:** Add `examples/openai.ts`, `examples/anthropic.ts`, `examples/gemini.ts` that read API keys
from environment variables. Examples must typecheck without installing the SDKs (use structural
types) or be excluded from `tsconfig.json`.
**Done when:** README links to them.
