# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

### Added

- `repairJson()`: extracts JSON from prose and markdown fences and repairs trailing/extra/missing
  commas, single/smart/backtick quotes, unquoted keys and values, comments, Python and JS literals,
  NaN/Infinity, non-standard numbers, invalid escapes, raw control characters, unescaped inner
  quotes, mismatched brackets and truncated output. Reports every repair with a code and position.
- `parseWithSchema()`, `parseWithSchemaOrThrow()`, `validate()`: JSON Schema validation via ajv
  (draft-07 and 2020-12) or Zod (optional peer), with JSON Pointer error paths.
- `withRetry()`: provider-agnostic call, repair, validate and re-prompt loop with precise fix-up
  messages.
- `parsePartialJson()`, `PartialJsonParser`, `streamPartialJson()`: best-effort partial values while
  output streams.
- `llm-json-fix` CLI with `--schema`, `--compact`, `--repairs`, `--partial`.
- Input-size and nesting-depth limits; `__proto__` keys cannot change prototypes.
- Linear-time JSON extraction with a bracket-depth cap (guards against crafted input).
