---
name: Clave prefix navigation
description: Why the clave prefix does NOT include the card number as a prefix step.
---

## Rule

The clave prefix is **["2", "1"]** — menu navigation only. The card is sent by the questionnaire handler when the IVR explicitly asks "captura tu número de cuenta…".

**Why:** Including the card as prefix step 2 caused it to fire on the wrong IVR prompt (the menu speech "obtener o cambiar tu clave…" instead of the card-capture prompt). This resulted in the card being sent before the IVR's DTMF Gather was open, causing rejection and immediate human-agent transfer.

**How to apply:** Never add data fields (card, expiry, CVV, etc.) to the prefix array. The prefix is solely for DTMF menu navigation. Data entry is always handled by classifyQuestion in the questionnaire phase.

## Related timing rules (same session)

- Questionnaire speechTimeout must be "auto" (VAD), not a fixed number — fixed delays cause DTMF to arrive after the IVR's Gather closes ("Tu respuesta no fue recibida").
- Use "w" (0.5 s) not "ww" (1 s) before data-field digits; yes/no answers keep their long prefix via playOptionDigits.
- For the card/account prompt, retry once with the same short pause if the IVR asks again; a repeated prompt alone is not proof that the number is invalid. Fail on the third prompt.
- classifyQuestion checks "nacimiento" BEFORE "vencimiento" — the nacimiento prompt contains "mes" and "año" which would otherwise falsely match the vencimiento regex.
