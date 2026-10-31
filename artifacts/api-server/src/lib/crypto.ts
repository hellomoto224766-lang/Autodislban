import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { config } from "./config";

/**
 * Cifrado simétrico en reposo para los datos sensibles del flujo de clave
 * (tarjeta, CVV, vencimiento y datos personales). Se usa AES-256-GCM, que además
 * de cifrar autentica el contenido (detecta manipulación).
 *
 * Formato del texto cifrado: `v1:<iv>:<tag>:<datos>` (cada parte en base64). El
 * prefijo permite distinguir un valor cifrado de un valor en claro heredado
 * (registros previos a este cambio): `decryptField` devuelve tal cual cualquier
 * valor que no tenga el prefijo, de modo que la migración es transparente.
 */
const PREFIX = "v1";
const ALGORITHM = "aes-256-gcm";
// Sal fija: la clave de cifrado se deriva del SESSION_SECRET del entorno. No es
// un valor secreto por sí mismo; solo separa el uso de la clave.
const KEY_SALT = "call-logs-field-encryption:v1";

let cachedKey: Buffer | null = null;

function getKey(): Buffer {
  if (!cachedKey) {
    cachedKey = scryptSync(config.sessionSecret, KEY_SALT, 32);
  }
  return cachedKey;
}

/** Cifra un valor. Los vacíos/nulos se devuelven sin cambios (nada que ocultar). */
export function encryptField(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined || plain === "") {
    return plain ?? null;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, getKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    PREFIX,
    iv.toString("base64"),
    tag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

/**
 * Descifra un valor cifrado con `encryptField`. Si el valor no tiene el prefijo
 * de cifrado (registro heredado en claro), lo devuelve tal cual.
 */
export function decryptField(
  value: string | null | undefined,
): string {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  if (!value.startsWith(`${PREFIX}:`)) {
    // Valor en claro heredado (anterior al cifrado): devolver sin cambios.
    return value;
  }
  const [, ivB64, tagB64, dataB64] = value.split(":");
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Valor cifrado con formato inválido");
  }
  const decipher = createDecipheriv(
    ALGORITHM,
    getKey(),
    Buffer.from(ivB64, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
