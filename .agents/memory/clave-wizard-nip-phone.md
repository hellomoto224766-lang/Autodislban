---
name: Clave fixed NIP and phone
description: Confirmed requirement that the clave flow uses configured fixed NIP and phone values.
---

## Rule
Keep NIP and phone fixed for the clave flow. Do not add either value to the user wizard. The original bot also uses fixed values, so a rejection after NIP should be investigated as a timing or IVR-state problem before changing these inputs.

**Why:** The user explicitly confirmed that both the independent bot and the working original bot use fixed NIP and phone values. A previous attempt to collect them per card was based on an incorrect diagnosis and was reverted.

**How to apply:** Preserve the configured fixed values in single and batch clave flows. When Banorte rejects around expiry/CVV/NIP, compare DTMF timing and state sequencing with the original bot instead of changing the wizard.
