---
name: Banorte saldo IVR — has the same menu, needs numeric speechTimeout
description: Corrected finding — /saldo DOES need the "3" like the generic flow; only the speechTimeout override is real. A prior version of this note claimed no menu digit — that was wrong, disproven by a real call transcript.
---

**Corrected finding (real call transcript, disproves an earlier version of this
note):** the Banorte balance-inquiry IVR greeting is the SAME long main menu as
the generic `/call` flow — "Si perdiste tu tarjeta marca 1... Para saldos...
marca 3... marca 4... marca 5... marca 6... marca 7... marca 8." There is no
short "va directo a pedir la tarjeta" greeting. `/saldo` must send "3" first,
exactly like `/call`.

**What actually happened when we removed the "3" (wrong fix):** the step-0
response (the card number) got sent straight into the main menu, which only
accepts a single digit 1-8. The IVR read "tu respuesta no fue recibida",
repeated the whole menu, and hung up after its own retry limit — the caller
heard the full 8-option menu loop 3 times with nothing pressed.

**The one real bug: speechTimeout.** The greeting is a long multi-sentence
monologue. `speechTimeout="auto"` cuts the Gather at the first short pause
(right after "Buenos días."), long before the menu options are read. A numeric
`speechTimeout` (~2.5s of silence) is needed so the Gather waits for the WHOLE
monologue to finish before firing the step-0 callback. This part of the
original diagnosis was correct and is kept (`speechTimeout` param threaded
through `buildStepTwiml`/`listenThen`, set to `2.5` for `callType: "saldo"`).

**Why the earlier note was wrong:** it was written from a stale/misremembered
log excerpt, not verified against a full real-call transcript. Lesson: before
special-casing IVR structure (skipping digits, menu steps) based on a snippet
of transcribed speech, get the FULL real transcript — partial ASR text can look
like a different prompt than what's actually there.

**How to apply:** `/saldo` and `/call` (and any future flow through the same
`buildStepTwiml` step machine) share the identical response order: `3` →
account number → access code → `1,1` (plus the token dance if
`includeToken`). Do not add an `includeMenuDigit`-style branch again without a
full verified transcript proving the menu is actually absent — the code no
longer has this parameter (removed after this correction) to avoid the
temptation. Only `speechTimeout` may legitimately vary per flow.

**Third real call — two more corrections, both confirmed directly by the user
(not just inferred from logs):**

1. **Per-step wait vs. no-wait pacing is not uniform.** The user explicitly
   walked through the real IVR behavior digit by digit: the initial "3" should
   be sent the instant the call connects, with NO listening for the greeting
   first — the menu's tone collector is armed from the start, so waiting only
   adds ASR-timing risk. The account/card number, and the access code, DO need
   a full wait for their respective prompts to finish before sending. The
   final two "1" presses (after the access code is accepted) should be sent
   back-to-back with no wait in between. Implemented by: making `step: 0` (not
   `step: null`) the very first thing sent on the initial GET — no
   listen-before-send phase — and collapsing the trailing `["1"], ["1"]` into
   one `["1", "1"]` response entry (sent together using the existing
   `gapBetweenDigits` pause, no intermediate Gather cycle). `buildStepTwiml`'s
   `step` param is no longer nullable.

2. **The DTMF lead pause before multi-digit tones was too short.** A server-log
   correlation of the same call showed the card number was sent with only a
   single `"w"` (0.5s) lead pause and the IVR responded "tu respuesta no fue
   recibida" — i.e. it never registered the tones. `clave.ts`'s `playDigits`
   already uses `"ww"` (1s) for this exact reason (see
   `ivr-fixed-timing.md`), but the generic step machine in `twiml.ts` had never
   been updated to match. Fixed: multi-digit responses in `buildStepTwiml` now
   use `"ww"` lead pause, matching the proven clave-flow pattern.

Also raised `LISTEN.timeout` (the Gather's max-initial-silence fallback) from
12s to 20s: the same call showed a `noinput` firing before the IVR had even
started saying its (slow, post-validation) response, causing the code to
assume success and send the NEXT item in the sequence into a still-open prompt.
This is a blunt mitigation, not a structural fix — `needsRetry` still treats
`noinput` as "accepted" unconditionally, which is only safe if the IVR reliably
responds within the window.

**Fourth real call — confirmed the "3" and card-send timing now work, but
surfaced a NEW failure mode: a numeric `speechTimeout` override that never
fires when the IVR's own retry loop ends in an abrupt hangup.** Full recording
transcript: the card digits were sent right after "Captura tu número de
cuenta, plástico, cliente o crédito." (as intended), but the IVR then said
"Tu respuesta no fue recibida" and repeated the same short prompt 2 more
times, then "Lo sentimos, ha sobrepasado el límite de intentos... Banorte
agradece tu preferencia" and hung up — with NO second callback ever reaching
our server in between. Root cause: the numeric `speechTimeout` override (2.5s,
meant for the one long multi-clause menu monologue) had been applied to EVERY
listen in the saldo flow, not just that first one. A Gather with a numeric
speechTimeout only completes after that many seconds of trailing silence; the
short "no fue recibida" retry prompts have brief inter-sentence pauses but the
IVR hangs up almost immediately after the final one, so 2.5 continuous
silence seconds never accumulate before the call ends — the Gather is still
open, waiting, when the line drops, so no action callback and no noinput
redirect ever fire.

**Fix:** the numeric override now applies ONLY to the single Gather that
listens for the reaction to the initial blind "3" (set up in the GET
handler) — the one prompt actually long/multi-clause enough to need it. Every
other listen in the saldo step machine (reaction to the card, to the token, to
the access code, to repeated rejections) uses Twilio's default `"auto"`
speechTimeout, which ends on the first natural pause and lets the code react
(retry or advance) while the call is still up. Unconfirmed by a real call as
of this writing.

**How to apply:** when adding a numeric `speechTimeout` override for one
long/slow IVR prompt, thread it narrowly (only for the Gather that listens to
THAT specific prompt) rather than as a blanket flag for "this call type" —
otherwise every other short prompt in the same flow inherits a timeout tuned
for the wrong sentence length, and short rejection/retry loops that end in a
fast hangup will silently never produce a callback.

**Fifth/sixth real call — furthest progress yet (past the card, past the fake
token guesses, all the way to sending the real access code), which exposed two
separate NEW problems, one fixed, one still open:**

1. **Fixed: off-by-one bug in the retry path.** In this step machine,
   `currentStep` (read from `questionState`) means "the index of the NEXT
   response to send"; the data that was just judged (accepted or rejected) by
   the current `SpeechResult` lives at `currentStep - 1`. The "accept" path
   correctly sends `responses[currentStep]` (the new, next thing). But the
   "reject → retry" path was ALSO sending `responses[currentStep]` — which,
   because `currentStep` isn't decremented on rejection, is actually the data
   for the step AFTER the one that got rejected, never the rejected data
   itself. Concretely: the real IVR rejected the access code (sent at index 5)
   with "número inválido"; instead of resending the access code, the endpoint
   sent the final `["1","1"]` confirmation tones (index 6, meant for AFTER an
   accepted code) and then opened the final silent-capture window waiting for
   a balance that was never going to be read. Fixed by sending
   `responses[currentStep - 1]` specifically on the retry branch, leaving the
   accept branch untouched.
   **How to apply:** in any step machine where "advance" and "retry" share one
   response-building call, double check advance and retry aren't silently
   using the same index expression — they usually need different ones, since
   "what to send next" and "what to resend" are only the same index by
   coincidence at the very first step.

2. **Still open / not a code bug: this card's IVR path may require a genuine
   rotating token-device code, not just the static access code.** After the
   two intentionally-wrong fake token guesses, the real IVR did NOT accept the
   static access code as a fallback — it responded "Has ingresado un número
   inválido... favor de ingresar el código que aparece en tu token celular",
   i.e. it kept demanding a real one-time code from a physical/app token
   generator, which this system has no way to produce. The "guess wrong twice
   then send the static access code" design (see `ivr-fixed-timing.md` /
   `clave-ivr-real-flow.md` for its origin) may not universally satisfy every
   card's IVR variant. Needs a user decision (does this card actually have an
   enrolled cellular token app/device?) before attempting further automated
   fixes here — retrying the same static code, even with the off-by-one fix
   above, will just get rejected again if the IVR genuinely wants a live OTP.

**Unrelated but co-occurring on the same call:** `bot.telegram.sendAudio` threw
`ECONNRESET` uploading the recording after the call ended — a transient
network hiccup, not caused by the above. Added a 3-attempt retry
(`sendAudioResilient` in `routes/twilio.ts`) around both `sendAudio` call
sites (saldo and clave flows) so one flaky upload doesn't turn an otherwise-
fine call into a "❌ Hubo un error procesando la grabación" message.

**Seventh real call — resolved item 2 above, and in a way that reversed the
initial assumption: the static access code is NOT universally rejected.** A
later call with the off-by-one fix live went all the way through — both fake
token guesses, the static access code accepted on the first try, `1,1`, and a
real balance read back ("738 pesos y 21 centavos"). So the 6th call's
rejection was not a permanent per-card requirement for a live OTP; it can be
intermittent/context-dependent on the bank side. **Design implication:**
don't replace the static-code path outright with a "always ask Telegram for a
live code" flow — that would force a manual step even on calls where the
static code would have worked fine (as this one did). Instead, keep the
static code as the first attempt at that step and only fall back to asking
Telegram for a real token-device code when the IVR actually rejects it
(gate the live-code path on the existing `needsRetry` flag at that step, not
on merely reaching the step). See `live-code-fallback.md` for the mechanism
(passive hold/poll loop, no Twilio REST call control).
