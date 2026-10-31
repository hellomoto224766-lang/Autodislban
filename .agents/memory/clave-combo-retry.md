---
name: Clave combo retry system
description: Automatic retry across 16 answer combinations when a clave call fails; key design constraints and validated behavior.
---

## Rule
When a completed clave call has `succeeded=false`, `handleStatus` may start a new call with the next combination in `CLAVE_COMBINATIONS`. The user requires a maximum of **6 calls total per card**: one initial call plus five retries. Sensitive data is read from the **in-memory `log` object** (populated by `findLog` before the wipe runs).

## Key constraints
- **2 attempts per question per call** (`attempt >= 2` → hang up). These are 2 full IVR questionnaire passes, not 2 back-to-back asks of the same question. The IVR cycles through ALL questions, says "información incorrecta" if wrong, then repeats the full questionnaire.
- **Same answer within one call:** if Banorte repeats a question, resend the same digit. Only a new call may use a different combination.
- **`retiros` and `cuantasTarjetas` values**: only `"0"` and `"1"` — they are numeric counts, never `"2"`.
- **16 combinations** (all 2^4): cuantasTarjetas (0,1) × compra (1,2) × retiros (0,1) × hipotecario (1,2). `otrasTarjetas` derived: cuantasTarjetas=0 → "2", =1 → "1". Ordered: Group A (no retiros, no hipo) combos 0–3, Group B (con retiros, no hipo) 4–7, Group C (no retiros, con hipo) 8–11, Group D (con retiros, con hipo) 12–15.
- **Retry cap:** only the first five combinations may be used as retries, because the initial call counts as attempt 1 and the user explicitly capped the process at 6 calls total.
- **No retry on `service_unavailable`** failReason — that's a bank outage, not wrong data.

## Wipe timing
`handleTwiml` only wipes sensitive data when `result.justSucceeded` (success). Failures defer the wipe to `handleStatus`, which reads the data from `log` (still in memory), starts the retry call, then wipes. This avoids reading already-wiped nulls.

## lastSpeech field
`ClaveState.lastSpeech` captures the last IVR utterance (≤200 chars) when `finish(false)` is called. Shown in Telegram retry/failure notifications for diagnosis.

## Validated
Two real calls (IDs 57, 58) both succeeded with `succeeded: true`. The retry system hasn't been needed yet — calls are succeeding on first attempt.

**Why:** The IVR is stateful per questionnaire cycle, not per question. A new call is needed after Banorte hangs up, but the user explicitly limited the process to six calls total to avoid excessive dialing.
