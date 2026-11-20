import { config } from "../lib/config";
import { logger } from "../lib/logger";
import { getTwilioFromNumbers } from "./config-store";

/** Tiempo que un número queda fuera de rotación tras fallar. */
const COOLDOWN_MS = 10 * 60 * 1000;

const cooldowns = new Map<string, number>();
let cursor = 0;

function isCooling(number: string): boolean {
  const until = cooldowns.get(number);
  if (until === undefined) return false;
  if (until <= Date.now()) {
    cooldowns.delete(number);
    return false;
  }
  return true;
}

/**
 * Rota el pool para que el índice 0 sea el siguiente número disponible y deja
 * los números en enfriamiento al final. Si todos están en enfriamiento se usa
 * el pool completo igual, para no quedarse sin línea.
 */
export function rotateNumbers(pool: string[]): string[] {
  const usable = pool.filter((n) => !isCooling(n));
  const candidates = usable.length > 0 ? usable : pool;
  const start = cursor % candidates.length;
  cursor = (cursor + 1) % 1_000_000;
  const rotated = [...candidates.slice(start), ...candidates.slice(0, start)];
  const cooling = usable.length > 0 ? pool.filter((n) => isCooling(n)) : [];
  return [...rotated, ...cooling];
}

/** Marca un número como caído para saltarlo durante el enfriamiento. */
export function markFromNumberFailed(number?: string | null): void {
  if (!number) return;
  cooldowns.set(number, Date.now() + COOLDOWN_MS);
  logger.warn({ number, cooldownMs: COOLDOWN_MS }, "numero saliente en enfriamiento");
}

/** Solo para pruebas. */
export function resetFromNumberCooldowns(): void {
  cooldowns.clear();
  cursor = 0;
}

export const OUTGOING_FALLBACK = () => config.twilio.phoneNumber;

export async function getRotatedFromNumbers(): Promise<string[]> {
  const stored = await getTwilioFromNumbers();
  const pool = stored.length > 0 ? stored : [config.twilio.phoneNumber];
  return rotateNumbers(pool);
}
