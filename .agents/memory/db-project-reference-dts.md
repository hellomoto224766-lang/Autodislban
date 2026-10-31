---
name: db project reference .d.ts staleness
description: Why api-server typecheck fails after adding new lib/db schema exports, and how to fix it.
---

The `lib/db` package is a composite TypeScript project (`composite: true`,
`emitDeclarationOnly`, `outDir: dist`). Other packages (e.g.
`artifacts/api-server`) consume it as a project reference and typecheck against
its **prebuilt `.d.ts`**, not its source.

**Symptom:** After adding a new file under `lib/db/src/schema/` and exporting it
from the barrel, `pnpm --filter @workspace/api-server run typecheck` fails with
`error TS2305: Module '"@workspace/db"' has no exported member 'X'` — even though
the export clearly exists in source.

**Why:** api-server's `typecheck` runs `tsc -p tsconfig.json --noEmit`, which
does not rebuild referenced projects. It reads the stale `lib/db/dist/*.d.ts`
from the last build.

**How to apply:** After changing `lib/db` exports, rebuild its declarations
before typechecking dependents:
`npx tsc --build lib/db/tsconfig.json --force`.
Note the runtime is unaffected — the esbuild bundle (`build.mjs`) resolves
`@workspace/db` to source directly, so the dev server works even when the
`.d.ts` is stale; only typecheck breaks.
