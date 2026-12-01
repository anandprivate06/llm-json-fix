# Contributing to llm-json-fix

Thanks for helping! Bug reports with a real (anonymized) model output are the most useful
contribution, followed by new test fixtures and focused fixes.

## Development setup

Requires Node.js 20 or later.

```sh
npm ci            # install exact dependencies from the lockfile
npm run lint      # biome (format + lint)
npm run typecheck # tsc --noEmit, strict
npm test          # vitest, offline, no API keys needed
npm run build     # compile to dist/
```

`npm run lint:fix` applies formatting and safe lint fixes.

If `npm install` (not `npm ci`) crashes while resolving peer dependencies, the repository's
`.npmrc` already sets `legacy-peer-deps=true` to work around a known npm resolver issue.

## Project layout

| Path | What lives there |
| --- | --- |
| `src/repair.ts` | Extraction (`extractJson`) and the lenient parser (`LenientParser`), repair codes |
| `src/schema.ts` | JSON Schema (ajv) / Zod validation and error mapping |
| `src/retry.ts` | `withRetry` and the default fix-up prompt |
| `src/stream.ts` | Partial / streaming parsing |
| `src/cli-main.ts` | CLI logic (testable); `src/cli.ts` is the bin entry |
| `tests/fixtures/cases.ts` | The table of broken LLM outputs and expected values |

## Adding a repair fixture

1. Add an entry to `REPAIR_CASES` in `tests/fixtures/cases.ts` with `name`, `input`, `expected`
   and the repair `codes` you expect.
2. Run `npm test`. If it fails, fix the parser in `src/repair.ts`.
3. Keep fixtures realistic and free of personal data.

## Guidelines

- Keep runtime dependencies minimal (currently only `ajv`). Discuss new ones in an issue first.
- Every repair must be reported through `this.log(code)` so users can see what changed.
- Parsing must stay linear-time and bounded in depth; add a performance regression test for
  anything that scans ahead.
- No network access in tests.
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:` ...).
- Update `CHANGELOG.md` under "Unreleased" for user-visible changes.

## Pull requests

CI runs lint, typecheck, build and tests on Node 20 and 22. Please make sure they pass locally,
and describe the input that motivated the change.

By contributing you agree that your contributions are licensed under the Apache-2.0 license and
that you follow the [Code of Conduct](CODE_OF_CONDUCT.md).
