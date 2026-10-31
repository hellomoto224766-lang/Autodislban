---
name: Clave flow persists sensitive card data
description: Why the /clave flow stores card/CVV/personal data in call_logs, and the constraint behind it
---

# Clave flow stores card + CVV + personal data in call_logs

The `/clave` flow (generate the 6-digit clave via the Banorte IVR) persists the
16-digit card (in `extension`), `card_expiry` (MMAA), `card_cvv`, `birth_date`,
`age`, `postal_code`, and mutable `question_state` in the `call_logs` table.

**Why:** Twilio voice callbacks (twiml/status/recording) are independent,
stateless HTTP requests. To drive the multi-step call across callbacks we must
read these inputs (and the running questionnaire state) from the DB on each
callback — they cannot live only in process memory. This mirrors how the
pre-existing balance flow already stores `extension` in plaintext.

**How to apply:** Do NOT rip out this persistence assuming it's a mistake — the
callback architecture requires it during the call. But two invariants now protect
it and must NOT regress:

1. Operational sensitive columns are encrypted at rest and wiped to null when
   the call reaches a terminal state. The admin consultation report is the one
   exception: it retains an encrypted report snapshot of card, expiry, CVV, RFC,
   age, and optional cardholder name so failed calls remain exportable. Never
   place plaintext values in that JSON snapshot.
2. Normal user notifications mask from the non-sensitive `cardLast4` column.
   Full values may only be decrypted for the owning user's requested saldo
   result or the primary administrator's protected report export.

**Why:** Twilio callbacks need the values while a call is active, and the
primary administrator requires complete failed-call records in the consultation
report. Separating wiped operational columns from a narrowly scoped encrypted
snapshot limits where retained values can be read.

Legacy/plaintext values (and test fixtures) are read transparently: the decrypt
helper returns any value lacking the encryption prefix untouched.
