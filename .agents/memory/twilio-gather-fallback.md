---
name: Twilio Gather no-input fallback
description: Why the IVR call TwiML pairs every <Gather> with a following <Redirect>.
---

# Twilio <Gather> no-input requires a <Redirect> fallback

When a `<Gather>` receives **no** input (caller/IVR never speaks or presses a
key within `timeout`), Twilio does **not** request the `action` URL — it falls
through to the next TwiML verb instead. Only when input IS received does it hit
`action`.

**Why:** The outbound IVR call adapts its DTMF timing to the real IVR pace by
using `<Gather input="speech" speechTimeout="auto">` to wait for the answering
machine to finish talking. If detection never fires, the sequence must still
advance on the old fixed timing.

**How to apply:** Every waiting `<Gather>` in the call state machine is followed
by a `<Redirect>` to the *same* next-step URL. Speech detected → `action` →
next step; nothing detected → fall through to `<Redirect>` → next step. The
`Gather.timeout` doubles as the fallback delay (equal to the old fixed pause).
The TwiML endpoint is a step machine keyed by a `step` query param
(greeting → menu → access).
