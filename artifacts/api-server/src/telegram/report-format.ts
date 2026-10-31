import { decryptField } from "../lib/crypto";
import { extractAmount, extractBalanceText, extractRetainedBalanceText } from "../services/balance";

export interface ReportSnapshot {
  card?: string;
  expiry?: string;
  cvv?: string;
  rfc?: string;
  age?: string;
  name?: string;
  clave?: string;
}

export interface ReportFormatInput {
  extension?: string | null;
  cardExpiry?: string | null;
  cardCvv?: string | null;
  cardLast4?: string | null;
  reportSnapshot?: ReportSnapshot;
  rfcForAdmin?: string;
  ageForAdmin?: string;
  cardholderNameForAdmin?: string;
}

export type ReportSuccessInput = {
  username: string;
  timestamp: string;
  clave?: string;
  cardLine: string;
  balanceText?: string;
  name?: string;
};

export type ReportFailureInput = {
  username: string;
  timestamp: string;
  cardLine: string;
  reason?: string | null;
};

const FAILURE_REASONS: Record<string, string> = {
  service_unavailable: "el servicio del banco no está disponible",
  card_blocked: "la tarjeta fue transferida a un ejecutivo",
  clave_already_set: "la tarjeta ya tenía una clave asignada",
  clave_block: "la tarjeta tiene bloqueo de clave",
  card_invalid: "el número de tarjeta fue rechazado",
  invalid_prefix_response: "el IVR rechazó la respuesta inicial",
  question_attempts_exhausted: "se agotaron los intentos del cuestionario",
  questionnaire_limit: "se alcanzó el límite del cuestionario",
  verification_failed: "falló la verificación de la clave",
  ivr_hangup: "la llamada terminó antes de completar el proceso",
  combos_exhausted: "se agotaron las combinaciones de respuestas",
  twilio_call_failed: "la llamada no pudo completarse",
  card_rejected: "la tarjeta fue rechazada",
  transfer: "el banco transfirió a un ejecutivo",
  code_rejected: "la clave de acceso fue rechazada",
  no_balance: "no se detectó el saldo",
  token_exhausted: "se agotaron los intentos del token",
  unknown: "no se pudo completar la consulta",
};

export function summarizeReportFailure(reason?: string | null): string {
  if (!reason) return "no se pudo completar la consulta";
  return FAILURE_REASONS[reason] ?? "no se pudo completar la consulta";
}

export function formatReportSuccess(input: ReportSuccessInput): string {
  const lines = [`Consultada por: ${input.username} el ${input.timestamp}`];
  if (input.clave) lines.push(`Clave ${input.clave}`);
  lines.push(`✅${input.cardLine}`);
  if (input.balanceText) {
    const main = extractBalanceText(input.balanceText) || input.balanceText.trim();
    const amount = extractAmount(main);
    const spoken = main
      .replace(/^tu\s+saldo(?:\s+disponible)?\s+es\s+de\s+/i, "")
      .replace(/[.\s]+$/, "");
    const displaySpoken = spoken
      ? spoken.charAt(0).toUpperCase() + spoken.slice(1)
      : main;
    lines.push(`Saldo: ${displaySpoken}${amount ? `💰${amount}` : ""}`);
    const retained = extractRetainedBalanceText(input.balanceText);
    const retainedAmount = extractAmount(retained);
    if (retainedAmount) lines.push(`Retenido🔒${retainedAmount}`);
  }
  if (input.name) lines.push(input.name);
  return lines.join("\n");
}

export function formatReportFailure(input: ReportFailureInput): string {
  return [
    `No se generó la clave de : ${input.username} el ${input.timestamp}`,
    `❌ ${input.cardLine}`,
    summarizeReportFailure(input.reason),
  ].join("\n");
}

export const MAX_REPORT_FILE_BYTES = 4 * 1024 * 1024;

/** Divide el reporte sin cortar una consulta individual entre dos archivos. */
export function splitReportEntries(
  entries: string[],
  maxBytes = MAX_REPORT_FILE_BYTES,
): string[] {
  if (maxBytes <= 0) throw new Error("maxBytes must be greater than zero");
  const parts: string[] = [];
  let current: string[] = [];
  let currentBytes = 0;

  for (const entry of entries) {
    const separatorBytes = current.length > 0 ? Buffer.byteLength("\n\n", "utf8") : 0;
    const entryBytes = Buffer.byteLength(entry, "utf8");
    if (current.length > 0 && currentBytes + separatorBytes + entryBytes > maxBytes) {
      parts.push(current.join("\n\n"));
      current = [];
      currentBytes = 0;
    }
    current.push(entry);
    currentBytes += (current.length > 1 ? separatorBytes : 0) + entryBytes;
  }

  if (current.length > 0) parts.push(current.join("\n\n"));
  return parts;
}

function parseExpiry(raw: string | null | undefined): { month: string; year: string } {
  if (!raw) return { month: "??", year: "????" };
  const clean = raw.replace(/\D/g, "");
  if (clean.length >= 4) return { month: clean.slice(0, 2), year: `20${clean.slice(2, 4)}` };
  return { month: "??", year: "????" };
}

const read = (value?: string | null, fallback?: string): string =>
  decryptField(value) || (fallback ? decryptField(fallback) : "");

export function formatReportCardLine(log: ReportFormatInput): string {
  const snapshot = log.reportSnapshot;
  const full = read(log.extension, snapshot?.card) || `****${log.cardLast4 ?? "????"}`;
  const { month, year } = parseExpiry(read(log.cardExpiry, snapshot?.expiry));
  const cvv = read(log.cardCvv, snapshot?.cvv) || "???";
  return `${full}|${month}|${year.slice(-2)}|${cvv}`;
}

export function formatReportMetadata(log: ReportFormatInput): string[] {
  const snapshot = log.reportSnapshot;
  const rfc = read(log.rfcForAdmin, snapshot?.rfc);
  const age = read(log.ageForAdmin, snapshot?.age);
  const name = read(log.cardholderNameForAdmin, snapshot?.name);
  return [
    rfc ? `RFC ${rfc}` : "",
    age ? `EDAD ${age}` : "",
    name ? `NOMBRE ${name}` : "",
  ].filter(Boolean);
}