---
name: Twilio signature validation behind Replit proxy
description: Why Twilio signature checks pass through the Replit proxy, and how to verify without a real call.
---

# Twilio signature validation works behind the Replit proxy

Twilio signs the exact webhook URL it is given. This app both *tells* Twilio the
callback URLs and *reconstructs* them for validation from the same fixed
`config.publicBaseUrl` (derived from `REPLIT_DEV_DOMAIN`/`REPLIT_DOMAINS`), not
from the incoming `Host` header. Because both sides use the same constant, the
signed URL and the reconstructed URL (`publicBaseUrl + req.originalUrl`) match
even though the proxy sits in between.

**Why:** Reconstructing from the request `Host`/protocol would break behind the
mTLS proxy (proxy may present a different host/scheme). Anchoring on a fixed
`publicBaseUrl` avoids that mismatch. The `/api` prefix is preserved end to end
(router mounted at `/api`, artifact preview path `/api`), so `req.originalUrl`
already contains it.

**How to apply / how to verify without a real phone call:** Self-sign a request
with `twilio.getExpectedTwilioSignature(authToken, url, params)` using the same
`publicBaseUrl`, then send it *through the proxy* (`$REPLIT_DEV_DOMAIN`). For GET
the URL includes all query params and body params must be `{}`; for POST the URL
has no query and params are the form body. Expect valid-sig → 2xx (or 404 for an
unknown token, which still means it passed the guard) and bad-sig → 403. If a
valid self-signed request returns 403, the proxy is altering the URL and the
reconstruction needs adjustment (or use the `TWILIO_VALIDATE_SIGNATURE=false`
escape hatch).
