---
name: IONOS identity enrichment
description: Safety and matching rules for enriching Telegram balance results from the remote identity dataset.
---

For `/datos`, only enrich a result when the first 10 RFC characters locate CURP-prefix candidates and normalized full-name comparison leaves exactly one match. Return no enrichment for zero or multiple matches.

For `/curp` searches made with full names, accept one name per line and return the first exact normalized-name match for each in remote SQLite row order, even when multiple people share a name. This first-result behavior is intentional and user-requested.

**Why:** The remote dataset has about 97 million rows and only a CURP index. A name lookup cannot use an index; running one full-table scan per name times out. A ten-character RFC prefix can also match multiple people.

**How to apply:** Keep the main SQLite database read-only and host-key pinning. Put requested name variants in an indexed TEMP table, then resolve them in one exact-match scan. Run it after acknowledging Telegram so its 90s handler timeout cannot cancel the result.