---
name: api-server vitest typecheck gap
description: Why `pnpm run typecheck` fails on api-server test files, and how to validate instead.
---

# api-server vitest typecheck gap

`pnpm run typecheck` (and `typecheck:libs` + per-artifact `tsc`) fails in
`artifacts/api-server` with `Cannot find module 'vitest'` on any `*.test.ts`
file. The artifact's `tsconfig.json` uses `"types": ["node"]` and includes
`src`, so it compiles the test files but does not pull in vitest's types.

**Why:** This is pre-existing and unrelated to feature work — it fails on a
clean checkout too. It is a config gap, not a regression you introduced.

**How to apply:** Do not treat this typecheck failure as your bug. Validate
test correctness by running the `test` workflow (`pnpm --filter
@workspace/api-server run test`), which runs vitest with its own types. Note
vitest may not be installed after a fresh state — run `pnpm install` first if
`vitest: not found`.
