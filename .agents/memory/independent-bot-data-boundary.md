---
name: Independent bot data boundary
description: Durable isolation rule between this Telegram bot installation and the original bot.
---

This installation must use an exclusive Telegram bot token and physically separate tables for authorized users/credits, IVR configuration, and call history. Never add fallback behavior to the original Telegram token.

The intentional exception is Twilio: both bots share the same Twilio credentials, default phone number, and persisted `twilio_from_numbers` list from the original configuration table.

When the independent bot has no IVR destination yet, it copies the original `ivr_line` once into its own configuration. Later `/numero` changes remain independent.

**Why:** Sharing a Telegram token causes webhook or long-polling conflicts, while sharing users or call persistence mixes administrators, credits, and sensitive history. Twilio is deliberately shared so both bots use the same provider account and outbound number pool.

**How to apply:** New persistent features use the independent table set unless they specifically manage Twilio credentials or outbound numbers. Telegram startup, login, and webhooks must use only the independent token configuration.