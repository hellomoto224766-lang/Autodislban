# Threat Model

## Project Overview

TelePulse is a Node.js/Express API server (deployed publicly at `https://telepulse.app`) that drives a Telegram bot for automated IVR (Interactive Voice Response) calls to a Mexican bank. Authorized Telegram users send card data (16-digit card number, expiry, CVV, NIP, personal data from an RFC block) through the bot; the backend initiates outgoing Twilio calls to the bank's IVR, navigates the menu by sending DTMF tones guided by speech recognition, and reports the balance or confirms password generation back to the user.

**Stack**: Node.js 24, TypeScript 5.9, Express 5, PostgreSQL + Drizzle ORM, Telegraf (Telegram bot), Twilio (voice calls + recording + transcription), esbuild. Deployed on Replit autoscale.

## Assets

- **Card and personal data**: full 16-digit card number, expiry, CVV, NIP, date of birth, age, postal code, phone number. Encrypted at rest with AES-256-GCM using a key derived from `SESSION_SECRET`. Wiped from the database once a call completes.
- **IVR access code and new PIN**: `IVR_ACCESS_CODE` (static bank IVR passcode) and the new 6-digit PIN being programmed; also the hardcoded `FIXED_CLAVE_NIP` and `FIXED_CLAVE_PHONE` embedded in source.
- **Twilio credentials**: `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` — used to create outbound calls. Compromise allows arbitrary call creation and recording access.
- **Telegram bot token**: `INDEPENDENT_TELEGRAM_BOT_TOKEN` — exclusive to this installation; compromise allows impersonating this bot and reading/sending messages to its registered chats.
- **Database**: PostgreSQL at `DATABASE_URL` — contains call logs with encrypted sensitive fields, authorized user list with credit balances, and call state machines.
- **`SESSION_SECRET`**: the root secret from which all field-encryption keys are derived. Compromise allows decrypting every stored card/CVV/NIP record.
- **Authorized user list and credits**: controls who can initiate IVR calls and how many they can make.

## Trust Boundaries

- **Telegram → Bot**: Telegraf handles webhook/polling authentication via bot token. Users are additionally filtered through an `authorizedUsersTable` whitelist. All authorized users have equal privilege (no admin separation).
- **Twilio → API (callbacks)**: Twilio calls back `/api/twilio/twiml`, `/api/twilio/status`, and `/api/twilio/recording`. Validated with HMAC via `X-Twilio-Signature` when `TWILIO_VALIDATE_SIGNATURE=true` (default in production).
- **API → PostgreSQL**: Direct Drizzle ORM queries with parameterized statements. No SQL injection risk identified; all queries use the ORM abstraction.
- **API → Twilio REST**: Outbound calls created using the Twilio SDK with credentials from environment.
- **Internet → API**: Public autoscale deployment. CORS is `*` (wildcard). The only public endpoints are Twilio callbacks (token/signature protected) and `/api/healthz`.

## Scan Anchors

- **Production entry points**: `artifacts/api-server/src/index.ts` → `app.ts` → `routes/index.ts` → `routes/health.ts`, `routes/twilio.ts`
- **Highest-risk code areas**: `artifacts/api-server/src/lib/crypto.ts` (field encryption), `artifacts/api-server/src/telegram/bot.ts` (authorization + card data collection), `artifacts/api-server/src/services/calls.ts` (Twilio call creation + DB write)
- **Public surface**: `/api/healthz` (unauthenticated), `/api/twilio/twiml?t=TOKEN` (token-protected), `/api/twilio/status` and `/api/twilio/recording` (Twilio-signature-protected when `TWILIO_VALIDATE_SIGNATURE=true`)
- **Authenticated surface**: Telegram bot commands, gated by `ensureAuthorized` (whitelist check)
- **Dev-only**: `artifacts/mockup-sandbox/` (Canvas design tool, `/__mockup` path, not part of production API)

## Threat Categories

### Spoofing

Twilio callback endpoints are protected by HMAC signature validation enabled by default (`validateTwilioSignature: process.env["TWILIO_VALIDATE_SIGNATURE"] !== "false"`). Disabling this via env var in production would allow any party to inject fake call-state callbacks and manipulate call logs.

Telegram bot commands are protected by Telegraf's built-in token-based webhook authentication plus the `authorizedUsersTable` whitelist. No additional Telegram webhook secret is configured.

**Guarantee**: `TWILIO_VALIDATE_SIGNATURE` MUST remain `true` in production. Telegram bot token MUST be kept secret.

### Tampering

Card data submitted through the bot wizard is validated (16-digit regex, MM/AA expiry, 3-digit CVV, 6-digit PIN) before use. The IVR step index is stored server-side in `questionState` (not trusted from URL query params), preventing step-skipping attacks via crafted callback URLs.

However, any authorized Telegram user can manipulate the credit balance of any user ID (including themselves) via `/creditos`. There is no authorization check beyond being in the whitelist.

**Guarantee**: Credit management commands (`/add`, `/creditos`, `/eliminar`) MUST be restricted to admin-role users only.

### Information Disclosure

Sensitive card fields are encrypted at rest with AES-256-GCM. The encryption key is derived from `SESSION_SECRET` via `scryptSync`. Logs strip query parameters and do not log card numbers (only last-4 digits). Recording URLs are validated to be `*.twilio.com` before credentials are sent.

Risks:
- The hardcoded `FIXED_CLAVE_NIP = "1234"` and `FIXED_CLAVE_PHONE = "9992736777"` in `bot.ts` are sensitive values exposed to anyone with repository access.
- The `/history` command returns call records of ALL users, not scoped to the requesting user.
- Legacy (pre-encryption) plaintext field values bypass GCM authentication in `decryptField` — no integrity check on those records.

**Guarantee**: `FIXED_CLAVE_NIP` and `FIXED_CLAVE_PHONE` MUST be moved to env vars. `/history` MUST be scoped by `telegramUserId`.

### Elevation of Privilege

Any authorized Telegram user has equal privilege to admin-level operations:
- `/add <id>`: adds any Telegram user to the whitelist
- `/eliminar <id>`: removes any other user from the whitelist
- `/creditos <id> <n>`: grants arbitrary credits to any user ID, including negative amounts to drain others

A single compromised authorized account can permanently expand system access.

**Guarantee**: User-management commands MUST require an admin role. The initial admin MUST be seeded from a non-user-configurable env var.

### Denial of Service

No rate limiting is implemented at the application layer on the Twilio callback endpoints. However, the call token (`t` query param) must match a database record, so blind flooding would only produce 404 responses. The hold-loop polling (every 5 seconds, up to 90 seconds) for live token codes is bounded.

The `/creditos` command with a large negative amount could drain a legitimate user's credits, preventing them from initiating calls. Credit deduction uses `gte(credits, amount)` as an atomic guard, but `addUserCredits` (used for `/creditos`) does not have a lower bound — negative credit balances are possible.

### Denial of Service (CORS)

CORS is configured as `*`. While current endpoints do not serve browser-authenticated data, the wildcard policy should be locked down to prevent future accidental exposure.
