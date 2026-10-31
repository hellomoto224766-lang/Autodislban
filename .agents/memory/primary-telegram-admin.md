---
name: Primary Telegram admin
description: Distinguishes the initial Telegram administrator from administrators promoted in the database.
---

Only IDs configured through `TELEGRAM_ADMIN_USER_IDS` are primary administrators. Administrators promoted later through Telegram retain normal administrative powers but cannot view or execute the consultation-report export.

Consultation data must never be pushed live to administrators. It is stored for manual retrieval through the hidden `/reporte` command (with `/exportar` retained only as a hidden compatibility alias). Neither command should appear in Telegram menus or help.

**Why:** The export can include records belonging to every user. The user explicitly requires that live results go only to the consultation initiator and that all-user records remain exclusive to manual owner-level retrieval.

**How to apply:** Any new all-user consultation export must check primary-admin status on the server, remain undiscoverable in menus/help, and never be triggered automatically when a call succeeds.