---
name: Clave OPTION_ANSWERS strategy
description: Confirmed two-attempt answer strategy for IVR option questions in /clave flow, plus the real IVR phrase for otrasTarjetas.
---

## Confirmed strategy (user-approved)

| Key | 1st attempt | 2nd attempt | Notes |
|---|---|---|---|
| `retiros` | `"0"` | `"0"` | Quantity, not yes/no |
| `tarjetasCredito` | `"2"` (no) | `"2"` (no) | |
| `cuantasTarjetas` | `"0"` | `"0"` | Quantity |
| `otrasTarjetas` | `"2"` (no) | `"2"` (no) | |
| `compra`, `otraCompra`, `hipotecario`, `automotriz` | `"2"` | `"2"` | Always no |
| `banca` | depends on `includeToken` | same | Not in OPTION_ANSWERS |

**Rule:** A repeated question inside the same call must receive exactly the same answer. Answers may change only when a new call starts with the next configured combination.

**Why:** The user clarified that Banorte repeats a question when it did not capture the DTMF in time; changing the answer on that repetition corrupts the intended combination.

## otrasTarjetas classifier fix

The real IVR phrase is **"¿Manejas tarjetas adicionales de plástico con el cual ingresaste?"** — NOT "¿Cuenta con otras tarjetas?". The classifier must match both patterns:

```
/otra[s]?\s+tarjeta|tarjeta[s]?\s+adicional|adicional.*tarjeta|manejas\s+tarjeta/
```

**Why:** Without matching "adicionales", `classifyQuestion` returns `null` → bot sends no DTMF → IVR waits for input, times out, says "Tu respuesta no fue recibida" three times, then transfers to a human agent.
