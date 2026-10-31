---
name: Telegram report rate limits
description: Telegram flood-control behavior affecting large report files and progress updates
---

Telegram can apply a bot-wide flood-control delay when the bot sends many progress updates or batch notifications. The Bot API returns HTTP 429 with a `retry_after` value that can be much longer than a few seconds; a report may be generated successfully but its document upload can still be rejected.

**Why:** A generated `/registros` report was not delivered because the document upload used a direct Telegram call without delayed retry, while the bot was already rate-limited by a mass-call progress burst.

**How to apply:** Route report/document sends through the same 429-aware queue as text messages, preserve the in-memory document until the retry runs, and avoid logging the full Telegram error when it contains a Buffer.