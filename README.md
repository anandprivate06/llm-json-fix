# llm-json-fix

**Repair, validate and re-prompt for the broken JSON that LLMs return.**

````ts
import { repairJson } from "@anandprivate06/llm-json-fix";

repairJson("Sure! ```json\n{name: 'Ada', admin: True, tags: ['x',],\n```").value;
// => { name: "Ada", admin: true, tags: ["x"] }
````

> Package name: `@anandprivate06/llm-json-fix` (the unscoped name `llm-json-fix` is already taken on npm).
> Not published to npm yet; until the first release, install from GitHub: `npm i github:anandprivate06/llm-json-fix`. The CLI command is `llm-json-fix`.

## Why

Even with "JSON mode" or structured outputs, real applications still get:

- JSON wrapped in prose or markdown fences ("Sure! Here is the JSON: ...").
- JavaScript/Python-isms: single quotes, unquoted keys, trailing commas, comments, `True`/`None`, `NaN`, `undefined`.
- Output cut off by `max_tokens` in the middle of a string or array.
- Valid JSON that does not match your schema (wrong types, missing fields).

`JSON.parse` throws on all of these. This library fixes what can be fixed safely, tells you exactly
what it changed, validates the result, and, when the model really got it wrong, asks the model to
fix its own output with a precise list of errors.

It is provider-agnostic: no SDK dependency, no network access, no telemetry.

## Install

```sh
npm install @anandprivate06/llm-json-fix
# optional, only if you want to validate with Zod schemas
npm install zod
```

Requires Node.js 20 or later. ESM only. The only runtime dependency is [`ajv`](https://ajv.js.org/)
(for JSON Schema validation).

## 60-second quickstart

```ts
import { repairJson, parseWithSchema, withRetry } from "@anandprivate06/llm-json-fix";

// 1. Repair
const { value, repairs, complete } = repairJson('{"title": "Fix login", "tags": ["auth",');
// value    => { title: "Fix login", tags: ["auth"] }
// repairs  => ["closed unterminated objects/arrays (x2)"]
// complete => false  (the output was truncated)

// 2. Repair + validate (JSON Schema or Zod)
const schema = {
  type: "object",
  properties: { title: { type: "string" }, priority: { type: "integer", minimum: 1, maximum: 5 } },
  required: ["title", "priority"],
};
const r = parseWithSchema("{title: 'Fix login', priority: 'high'}", schema);
if (!r.ok) console.log(r.errors); // [{ path: "/priority", message: "must be integer", keyword: "type" }]

// 3. Call the model, repair, validate, and re-prompt on failure
const task = await withRetry({
  schema,
  maxAttempts: 3,
  messages: [{ role: "user", content: "Create a task for the login bug as JSON." }],
  call: async (messages) => {
    // Use any provider. Map messages to its format and return the text.
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({ model: "gpt-5-mini", messages }),
    });
    const data = await res.json();
    return data.choices[0].message.content;
  },
});
console.log(task.value, task.attempts);
```

## What gets repaired

| Problem                          | Example input                   | Result                      |
| -------------------------------- | ------------------------------- | --------------------------- |
| Markdown fence / prose           | `Sure! ```json {"a":1} ``` `    | `{"a":1}`                   |
| Trailing / extra commas          | `{"a": 1,}` `[1,,2]`            | `{"a":1}` `[1,2]`           |
| Missing commas                   | `{"a": 1\n "b": 2}` `[1 2]`     | `{"a":1,"b":2}` `[1,2]`     |
| Single / smart / backtick quotes | `{'a': “b”}`                    | `{"a":"b"}`                 |
| Unquoted keys                    | `{name: "x"}`                   | `{"name":"x"}`              |
| Unquoted string values           | `{status: active}`              | `{"status":"active"}`       |
| Comments                         | `// ...`, `/* ... */`, `# ...`  | removed                     |
| Python literals                  | `True`, `False`, `None`         | `true`, `false`, `null`     |
| JS literals                      | `undefined`, `NaN`, `Infinity`  | `null`                      |
| Non-standard numbers             | `+1`, `.5`, `5.`, `007`, `0xFF` | `1`, `0.5`, `5`, `7`, `255` |
| Unescaped inner quotes           | `{"q": "say "hi" now"}`         | `{"q":"say \"hi\" now"}`    |
| Raw newlines / tabs in strings   | `"a<newline>b"`                 | `"a\nb"`                    |
| Invalid escapes                  | `"C:\Users"`, `"\d+"`           | backslash kept literally    |
| Truncation                       | `{"a": [1, {"b": "hel`          | `{"a":[1,{"b":"hel"}]}`     |
| Incomplete trailing property     | `{"a": 1, "b":`                 | `{"a":1}`                   |
| Mismatched closer                | `{"a": [1, 2}`                  | `{"a":[1,2]}`               |

Every repair is reported in `repairs` (human-readable, de-duplicated) and `details`
(`{ code, message, position }` per occurrence), so you can log, alert on, or reject specific repairs.

## API

### `repairJson(text, options?)`

Returns `{ value, repairs, details, json, complete }`. Throws `JsonRepairError` when no JSON
value can be recovered (empty input, plain prose, garbage).

- `value`: the parsed value.
- `repairs: string[]`: what was fixed, e.g. `"removed trailing commas (x2)"`. Empty for valid JSON.
- `details: { code: RepairCode; message: string; position: number }[]`: one entry per repair.
- `json`: the value re-serialized as standard JSON.
- `complete`: `false` if the input looked truncated.

Options: `maxLength` (default 10,000,000 characters), `maxDepth` (default 512), `extract`
(default `true`; set `false` to disable searching for JSON inside prose/fences).

Valid JSON takes a fast path through `JSON.parse`.

### `parseWithSchema(text, schema, options?)`

Repairs, then validates against a **JSON Schema** (draft-07 by default, draft 2020-12 when
`$schema` says so) or a **Zod** schema (anything with `safeParse`). Never throws for bad input.

```ts
type ParseResult<T> =
  | { ok: true; value: T; repairs: string[]; details: RepairDetail[] }
  | {
      ok: false;
      stage: "parse" | "validate";
      errors: ValidationIssue[];
      value?: unknown;
      repairs;
      details;
    };
// ValidationIssue = { path: string /* JSON Pointer */, message: string, keyword?: string }
```

Options: `ajv` (your own Ajv instance, e.g. with `ajv-formats`; by default `format` is not
validated), `repair` (options for `repairJson`).

Also exported: `parseWithSchemaOrThrow` (throws `JsonRepairError` / `SchemaValidationError`),
`validate(value, schema)` for already-parsed values, and `formatIssues(issues)`.

### `withRetry({ call, messages, schema?, maxAttempts?, ... })`

1. Calls `call(messages)` (your function, any provider) and gets a string back.
2. Repairs and validates it.
3. On failure, appends the model's reply and a fix-up message such as:

   ```
   Your previous reply was JSON, but it does not match the required schema.

   Fix these errors:
   - /priority: must be integer

   The JSON must match this JSON Schema:
   ...
   Reply with only the corrected JSON value. No markdown code fences, no comments, no explanation.
   ```

4. Repeats until valid or `maxAttempts` (default 3) is reached, then throws `RetryExhaustedError`
   with every attempt's raw output and errors.

Options: `includeSchemaInFixPrompt` (default `true`, JSON Schema only), `buildFixPrompt` (custom
message), `onAttempt` (logging hook), `ajv`, `repair`. Errors thrown by `call` (network, rate
limits) are not retried; handle transport retries in your client. The input `messages` array is
never mutated.

### Streaming: `parsePartialJson`, `PartialJsonParser`, `streamPartialJson`

Render structured output while it streams:

```ts
import { PartialJsonParser, streamPartialJson } from "@anandprivate06/llm-json-fix";

const p = new PartialJsonParser<{ title?: string; steps?: string[] }>();
p.push('{"title": "Onboard'); // p.value => { title: "Onboard" }
p.push('ing", "steps": ["Sign'); // p.value => { title: "Onboarding", steps: ["Sign"] }

for await (const { value, complete } of streamPartialJson(textDeltas)) render(value, complete);
```

Partial strings are kept, open containers are closed, and a property whose key or value has not
arrived yet (`{"a": 1, "b": tr`) is left out. `parsePartialJson` never throws; it returns
`{ value: undefined }` until something usable arrives. Each push re-parses the buffer (linear
time per push), which is fine for typical responses.

## CLI

```sh
llm-json-fix [file] [--schema schema.json] [--compact] [--repairs] [--partial] [--max-length n]

echo "{a: 1, b: [True,],}" | llm-json-fix --compact      # {"a":1,"b":[true]}
llm-json-fix reply.txt --schema task.schema.json          # exit code 2 if invalid
llm-json-fix reply.txt --repairs                          # list repairs on stderr
```

Exit codes: `0` ok, `1` could not repair or bad usage, `2` schema validation failed.

## Data handling and security

- Pure, local computation. No network calls, no telemetry, no files written.
- Inputs are treated as untrusted: input length and nesting depth are bounded (configurable),
  `__proto__` keys become own properties and never change prototypes.
- `withRetry` sends the model's previous output and validation messages back to _your_ `call`
  function; you decide where that goes.

## Limitations

- Repairs are heuristics. Ambiguous input can be repaired in a way you did not intend (for example,
  an unescaped quote followed by a comma, or `"C:\new"` where `\n` is a valid escape). Check
  `repairs` / `details` and validate with a schema for anything important.
- Two inline values without a comma on the same line (`["a" "b"]`) are read as one string.
- Numbers outside the double-precision range lose precision exactly as with `JSON.parse`.
- Extraction picks a fenced block that starts with `{` or `[`, otherwise the longest bracketed
  span; it returns one JSON value, not several.
- JSON Schema `format` is not validated unless you pass an Ajv instance with formats.
- Standard Schema / Valibot / ArkType are not detected yet (Zod v3 and v4 are).

## Roadmap

- Standard Schema support (Valibot, ArkType, Zod via `~standard`).
- `extractAll()` for responses that contain several JSON blocks; JSON Lines.
- Options to forbid specific repairs (strict modes per repair code).
- Truly incremental streaming parser (no re-parse per chunk).
- Schema-guided repair (e.g. coerce `"5"` to `5` when the schema says integer).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/good-first-issues.md](docs/good-first-issues.md).
New broken-output fixtures are the most valuable contribution: add them to
[`tests/fixtures/cases.ts`](tests/fixtures/cases.ts).

## License

[Apache-2.0](LICENSE) © 2026 Anand Mishra
