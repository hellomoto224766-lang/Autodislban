import { db, appConfigTable, legacyAppConfigTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const IVR_LINE_KEY = "ivr_line";

export async function getConfigValue(key: string): Promise<string | null> {
  const rows = await db
    .select()
    .from(appConfigTable)
    .where(eq(appConfigTable.key, key))
    .limit(1);
  return rows[0]?.value ?? null;
}

export async function setConfigValue(
  key: string,
  value: string,
): Promise<void> {
  await db
    .insert(appConfigTable)
    .values({ key, value })
    .onConflictDoUpdate({
      target: appConfigTable.key,
      set: { value, updatedAt: new Date() },
    });
}

async function getLegacyConfigValue(key: string): Promise<string | null> {
  const rows = await db
    .select()
    .from(legacyAppConfigTable)
    .where(eq(legacyAppConfigTable.key, key))
    .limit(1);
  return rows[0]?.value ?? null;
}

/** Número fijo al que el bot llama para llegar al IVR. */
export async function getIvrLine(): Promise<string | null> {
  const independent = await getConfigValue(IVR_LINE_KEY);
  if (independent) return independent;

  // Inicialización única para instalaciones separadas: copiar el destino ya
  // configurado en el bot original. A partir de aquí `/numero` escribe solo en
  // la configuración independiente, así que futuros cambios no se mezclan.
  const legacy = await getLegacyConfigValue(IVR_LINE_KEY);
  if (!legacy) return null;
  await setConfigValue(IVR_LINE_KEY, legacy);
  return legacy;
}

export const setIvrLine = (value: string): Promise<void> =>
  setConfigValue(IVR_LINE_KEY, value);

// ---------------------------------------------------------------------------
// Números de salida de Twilio (el "from" en llamadas salientes).
// Se guardan como JSON array: ["+521234567890", "+521234567891"].
// Si está vacío, el sistema usa config.twilio.phoneNumber como fallback.
// ---------------------------------------------------------------------------
const TWILIO_FROM_NUMBERS_KEY = "twilio_from_numbers";

export async function getTwilioFromNumbers(): Promise<string[]> {
  const raw = await getLegacyConfigValue(TWILIO_FROM_NUMBERS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

export async function setTwilioFromNumbers(numbers: string[]): Promise<void> {
  await db
    .insert(legacyAppConfigTable)
    .values({ key: TWILIO_FROM_NUMBERS_KEY, value: JSON.stringify(numbers) })
    .onConflictDoUpdate({
      target: legacyAppConfigTable.key,
      set: { value: JSON.stringify(numbers), updatedAt: new Date() },
    });
}

const IVR_ACCESS_CODE_KEY = "ivr_access_code";

/** Clave de acceso de 6 dígitos que el bot usa al navegar el IVR de saldo. */
export const getIvrAccessCode = (): Promise<string | null> =>
  getConfigValue(IVR_ACCESS_CODE_KEY);

export const setIvrAccessCode = (value: string): Promise<void> =>
  setConfigValue(IVR_ACCESS_CODE_KEY, value);

// ---------------------------------------------------------------------------
// NIP y clave fija para el flujo de /clave.
// Estos valores son siempre los mismos para todas las tarjetas;
// se configuran una sola vez con /fijos.
// ---------------------------------------------------------------------------
const FIXED_NIP_KEY      = "fixed_nip";
const FIXED_NEW_CLAVE_KEY = "fixed_new_clave";

export const getFixedNip      = (): Promise<string | null> => getConfigValue(FIXED_NIP_KEY);
export const setFixedNip      = (v: string): Promise<void> => setConfigValue(FIXED_NIP_KEY, v);
export const getFixedNewClave = (): Promise<string | null> => getConfigValue(FIXED_NEW_CLAVE_KEY);
export const setFixedNewClave = (v: string): Promise<void> => setConfigValue(FIXED_NEW_CLAVE_KEY, v);
