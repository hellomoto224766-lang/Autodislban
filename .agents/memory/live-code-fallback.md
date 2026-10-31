---
name: Live human code injection into an in-progress Twilio call
description: Passive hold/poll pattern for pulling a real-time human-provided code (e.g. a phone token OTP) into a live automated IVR call via Telegram, without using Twilio's live-call REST control API.
---

**Problem:** an automated IVR call sometimes needs a code only a human can
provide in the moment (e.g. a rotating token-device OTP), but the call is
already in progress and driven by TwiML callbacks, not a REST session we
control interactively.

**Chosen approach: passive hold/poll loop, not live-call REST control.**
Avoided `client.calls(sid).update()` (Twilio's REST API for redirecting a
live call) for complexity reasons. Instead: when the step machine reaches the
point where the human code is needed, respond with `<Pause length="N"/>
<Redirect>` back to the same TwiML endpoint with a `hold=1` marker. Each
redirect is a cheap "is the code here yet?" poll; if not, pause and redirect
again. A human's answer (e.g. typed into a Telegram bot as plain digits) is
written into the call's own persisted state; the next poll tick picks it up
and sends it into the call.

**Why:** REST-based live-call control adds a second control plane and error
surface (call-not-found races, state sync between the poll loop and the REST
update) for a problem the existing step-machine polling loop already solves
for free, since the flow is already a chain of TwiML callbacks.

**Key gotcha:** a poll/hold tick is NOT a real reaction from the IVR — it's
our own `<Redirect>` firing. If the step machine's normal per-callback state
mutation (advance/retry counters) runs unconditionally at the top of the
handler, a hold tick gets misread as "the IVR said something" and corrupts
the step/retry counters. Detect the hold tick (its own query marker) and
branch to the code-check logic BEFORE any of the normal accept/reject state
mutation runs.

**Product-decision gotcha:** don't gate the live-code branch on merely
*reaching* the step that needs it — gate it on the step actually being
*rejected first*. The "default"/automatic value may work most of the time;
always-ask-a-human turns every call into a manual one even when unnecessary.
Reuse the existing retry/rejection signal at that step as the trigger, and
reuse the existing retry-count cap as the give-up condition — no new counter
needed.

**How to apply:** any time "inject a live human answer into an in-progress
automated multi-step phone call" comes up again, reach for this same
pause+redirect+external-write-then-poll pattern before reaching for
call-control REST APIs.
