function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function getPublicBaseUrl(): string {
  const explicit = process.env["PUBLIC_BASE_URL"];
  if (explicit) return explicit.replace(/\/$/, "");

  const devDomain = process.env["REPLIT_DEV_DOMAIN"];
  const prodDomain = process.env["REPLIT_DOMAINS"]?.split(",")[0]?.trim();
  // REPLIT_DOMAINS tiene precedencia: en producción ambas variables existen,
  // pero REPLIT_DOMAINS apunta a la URL pública real. devDomain es el fallback
  // solo para el entorno de desarrollo donde REPLIT_DOMAINS no está seteado.
  const domain = prodDomain ?? devDomain;
  if (!domain) {
    throw new Error(
      "No public base URL available. Set PUBLIC_BASE_URL or run inside Replit (REPLIT_DEV_DOMAIN).",
    );
  }
  return `https://${domain}`;
}

const ivrAccessCode = requireEnv("IVR_ACCESS_CODE");

export const config = {
  // Secreto del que se deriva la clave de cifrado en reposo de los datos
  // sensibles (tarjeta, CVV, etc.) del flujo de clave.
  sessionSecret: requireEnv("SESSION_SECRET"),
  twilio: {
    accountSid: requireEnv("TWILIO_ACCOUNT_SID"),
    authToken: requireEnv("TWILIO_AUTH_TOKEN"),
    phoneNumber: requireEnv("TWILIO_PHONE_NUMBER"),
  },
  telegram: {
    // Este proyecto usa un token exclusivo. No hacer fallback al token legado:
    // reutilizarlo volvería a conectar el bot original y causaría conflictos de
    // webhook/long polling entre ambas instalaciones.
    botToken: requireEnv("INDEPENDENT_TELEGRAM_BOT_TOKEN"),
    // Whitelist inicial. Se siembra en la base de datos al arrancar; después
    // se administra desde Telegram con /adduser y /removeuser.
    allowedUserIdsSeed: (process.env["INDEPENDENT_TELEGRAM_ALLOWED_USER_IDS"] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    adminUserIdsSeed: (process.env["INDEPENDENT_TELEGRAM_ADMIN_USER_IDS"] ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  },
  ivrAccessCode,
  // Clave nueva de 6 dígitos que se programa en el flujo de generación de clave.
  // Por defecto coincide con la clave de acceso; se puede sobreescribir.
  ivrNewClave: process.env["IVR_NEW_CLAVE"] ?? ivrAccessCode,
  publicBaseUrl: getPublicBaseUrl(),
  // Validación de firma de Twilio en los callbacks. Activada por defecto
  // (secure-by-default). Poné TWILIO_VALIDATE_SIGNATURE=false solo para
  // depurar localmente.
  validateTwilioSignature:
    process.env["TWILIO_VALIDATE_SIGNATURE"] !== "false",
} as const;
