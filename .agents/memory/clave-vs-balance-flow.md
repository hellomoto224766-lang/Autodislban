---
name: Clave vs balance IVR call flows
description: How the two Twilio call flows coexist on one route and differ in state handling
---

# Two IVR call flows share one twiml route, differ in state model

`call_logs.call_type` ('balance' default, or 'clave') selects which flow a Twilio
callback drives. Both hit the same `/api/twilio/twiml` route.

- **balance** (saldo): stateless, driven by the `step` index in the callback URL
  (`buildStepTwiml`). Fixed sequence, then records audio and transcribes.
- **clave**: driven by `call_logs.question_state` (jsonb) read+rewritten on every
  callback (`buildClaveTwiml`). Phases greeting→prefix→questionnaire→confirm→done.
  Classifies the IVR's `SpeechResult` to answer a randomly-ordered questionnaire.

**Why:** the clave questionnaire order is random, so a fixed URL-step sequence
can't work — it needs persisted, per-callback mutable state. Twilio callbacks are
sequential per call, so DB read-modify-write of the state is safe.

**How to apply:** when touching the twiml route or adding a third flow, branch on
`call_type` early and keep the balance path untouched (its tests assert
`completed` status does nothing and it never notifies on success). Success of a
clave call is marked in `handleTwiml` (`justSucceeded` → status completed +
notify); failure is notified in `handleStatus` on `completed` when
`question_state.succeeded` is not true — this split avoids double notification.

**Real-call bug found (5th real test of the saldo flow):** `services/calls.ts`
encrypts `extension` at rest whenever it looks like a 16-digit card
(`encryptExtension`), which is true for BOTH `clave` and `saldo`/`balance`
calls that dial a card number — encryption isn't clave-exclusive. The clave
branch always decrypted it (`decryptField(log.extension)`), but the balance
branch was copy-pasted from an era before saldo-by-card existed and used
`log.extension` raw. Result: the ciphertext string itself (`v1:<iv>:<tag>:
<data>`, full of letters/`:`/`/`/`+`/`=`) was fed as Twilio `<Play digits>`,
which only accepts `0-9*#w` — no valid tone ever reached the IVR, so it said
"tu respuesta no fue recibida" and looped until its own retry limit hung up.
Fixed by decrypting once (`decryptField(log.extension) ?? ""`) and reusing
that value in both the GET and POST branches of the balance flow.

**Why this stayed hidden through 4 earlier real-call debugging rounds:** every
prior fix targeted call *timing* (barge-in on "3", DTMF lead pause, Gather
speechTimeout) because the symptom — "tu respuesta no fue recibida" — reads
exactly like a timing/ASR problem. The transcript never showed WHAT was
actually dialed, so nothing pointed at content until the DB's `extension`
column was inspected directly and turned out to hold a `v1:`-prefixed blob.

**How to apply:** when a field is encrypted at rest for one call flow, check
EVERY code path that reads it before assuming only the "obvious" flow needs
`decryptField` — grep for the column name across the whole file, not just the
branch you're editing. And when debugging "the IVR didn't accept my input"
after ruling out timing, inspect the actual DB row for the value that was
about to be dialed, not just the transcript of what the IVR said back.
