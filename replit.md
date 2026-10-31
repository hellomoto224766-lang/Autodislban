# Bot IVR independiente

Bot de Telegram independiente para gestionar usuarios, créditos y llamadas IVR con su propio historial y configuración.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string
- Required secret: `INDEPENDENT_TELEGRAM_BOT_TOKEN` — token exclusivo del bot nuevo
- Initial admin env: `INDEPENDENT_TELEGRAM_ADMIN_USER_IDS` — IDs numéricos separados por coma
- IONOS enrichment secrets: `IONOS_SSH_HOST`, `IONOS_SSH_PORT`, `IONOS_SSH_USERNAME`, `IONOS_SSH_PASSWORD`
- IONOS SSH verification env: `IONOS_SSH_HOST_FINGERPRINT`

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

_Populate as you build — short repo map plus pointers to the source-of-truth file for DB schema, API contracts, theme files, etc._

## Architecture decisions

- El bot nuevo no reutiliza ni acepta como fallback `TELEGRAM_BOT_TOKEN`.
- Usuarios/créditos, configuración IVR e historial usan tablas físicas `independent_*`; las tablas originales se conservan intactas.
- Ambos bots comparten las credenciales de Twilio y la lista `twilio_from_numbers` de la configuración original.
- Si el bot independiente aún no tiene destino IVR, copia una sola vez el `ivr_line` original; después `/numero` lo administra por separado.
- Telegram usa webhook en producción y long polling solo en desarrollo cuando no existe un webhook activo.
- Los resultados de saldo con nombre y RFC se enriquecen desde la base SQLite remota de IONOS; solo se acepta una coincidencia única de nombre completo y prefijo RFC/CURP.

## Product

_Describe the high-level user-facing capabilities of this app once they exist._

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
