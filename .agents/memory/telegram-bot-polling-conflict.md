---
name: Telegram bot long-polling token conflict across environments
description: Why /call (or any bot command) intermittently fails or hits an empty DB while task agents run.
---

The api-server calls `bot.launch()` (Telegraf long polling) on startup. Long
polling with a given bot token is **exclusive**: Telegram allows only one active
`getUpdates` consumer per token. Whichever instance polls most recently wins;
the others get `409: Conflict: terminated by other getUpdates request`.

**Symptom:** A user command like `/call` "fails" (e.g. "No se pudo iniciar la
llamada") even though the main app is configured correctly, and the main app's
`call_logs` table is empty afterward. Meanwhile the main workflow logs show the
409 launch error.

**Why:** Task agents run in isolated environments but share the same
`TELEGRAM_BOT_TOKEN` secret. When a task agent starts the api-server workflow
(to typecheck/test), its bot instance steals the polling lock and handles the
user's Telegram messages against **its own (usually empty) database branch** —
so config/whitelist look missing there and the command fails.

**How to apply:**
- If bot commands misbehave while a task is IN_PROGRESS/MERGING, suspect this
  first. It self-resolves once only one environment runs the bot; restart the
  main workflow to reclaim the polling lock.
- Do not "fix" it by editing main app logic — the main code/DB is fine.
- Durable mitigation to consider: gate `bot.launch()` so it only runs in the
  primary/deployed environment, or move off long polling to webhooks (single
  endpoint, no exclusive-consumer race).
