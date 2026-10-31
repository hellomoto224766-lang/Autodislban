---
name: Live call cancellation
description: Durable rules for canceling active Telegram/Twilio requests safely.
---

## Rule

Cancellation must be scoped to the Telegram owner and persisted as a terminal state before asking Twilio to stop the call. Late voice, status, and recording callbacks must not overwrite that state or send results.

Callback result, transport status, and delivery status are separate facts. Claim callback state with a database compare-and-set before side effects; do not rely on an in-process lock for idempotency.

**Why:** Twilio does not use one termination status for every phase: queued calls accept `canceled`, while connected calls must be updated to `completed` to hang up. Combo flows also remain logically active between clave success and the automatic saldo launch.

**Why:** Voice, status, and recording callbacks can overlap or arrive late. Telegram can also reject delivery after the IVR result exists, so combining the three states can duplicate notices or misreport success.

**How to apply:** Resolve the live Twilio status before termination, use a conditional database claim, allow cancellation during a pending combo transition, and guard every callback/retry/result path against the persisted canceled state. Track result, transport, and delivery separately. Refund only the unused saldo portion of a canceled combo, idempotently.