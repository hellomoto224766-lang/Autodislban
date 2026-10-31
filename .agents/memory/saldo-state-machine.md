---
name: Saldo state machine rewrite
description: /saldo replaced step-based handler with phrase-detection state machine; live-code polling mechanism removed.
---

## Rule
The saldo flow uses a phrase-detection state machine in `artifacts/api-server/src/twilio/saldo.ts`, not the old step-based `buildStepTwiml`/`buildResponses` approach.

## Phases
`menu → card → [token_r1 → token_r2 → token_end →] code → confirm1 → done`

- **menu**: after "3" is sent; re-listens (up to 3×) on greeting-only speech; sends card on any account prompt (`cuenta|plástic|client|crédit`).
- **card**: detects `token|celular` → sends "2" → token_r1; detects rejection → retries card (max 3); any other speech → sends access code → code.
- **token_r1/r2/end**: two random seeded codes sent intentionally to be rejected; then falls through to code phase.
- **code**: rejection → retry access code (max 3); any other speech → sends "1" → confirm1.
- **confirm1**: any speech → sends "1", pauses, hangs up with `succeeded: true`.

## Key facts
- GET handler: plays "3" + `listenThen(vr, actionBaseUrl, 2.5)`. Persists `initialSaldoState()` = `{ phase: "menu", retries: {}, succeeded: false }`.
- POST handler: calls `buildSaldoTwiml`, persists only `questionState` (not `status`). Status is set later by `handleStatus` when Twilio confirms the call ended.
- The live-code waiting/polling mechanism (`buildHoldTwiml`, `handleLiveCodeStep`, `LIVE_CODE_TIMEOUT_MS`) was **removed**. The `liveCode` field still exists in `SaldoState` for bot.ts structural compatibility but the polling infrastructure is gone.
- `SaldoLiveCodeState` in bot.ts: `retries` is now `Record<string, number>` (string keys).
- `BalanceState` interface and all old step-based twiml imports removed from `twilio.ts`.

**Why:** The old step-based handler used URL params (`&step=N`) to track progress, which was fragile and required knowing the layout up-front. Phrase detection adapts to what the IVR actually says.

**How to apply:** When debugging /saldo failures, check `questionState.phase` and `questionState.retries` in call_logs. Retry limits: card=3, code=3, menu re-listens=3.
