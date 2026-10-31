export interface ParsedMasaldoLine {
  card: string;
  expiry: string;
  cvv: string;
  birthDate: string;
  age: string;
  postalCode: string;
  rfc: string;
  cardholderName?: string;
}

export interface ParsedSaldoLine {
  card: string;
  expiry?: string;
  cvv?: string;
  rfc?: string;
  birthDate?: string;
  age?: string;
  postalCode?: string;
  cardholderName?: string;
}

export function birthDateFromRfc(rfc: string): string | undefined {
  const m = rfc.trim().match(/^[A-ZÁÉÍÓÚÑ&]{4}(\d{2})(\d{2})(\d{2})/i);
  if (!m) return undefined;
  const [, yy, mm, dd] = m;
  const fullYear = Number(yy) >= 25 ? `19${yy}` : `20${yy}`;
  return `${dd}/${mm}/${fullYear}`;
}

export function ageFromBirthDate(ddmmyyyy: string): string {
  const [dd, mm, yyyy] = ddmmyyyy.split("/").map(Number) as [number, number, number];
  const now = new Date();
  let age = now.getFullYear() - yyyy;
  if (now.getMonth() + 1 < mm || (now.getMonth() + 1 === mm && now.getDate() < dd)) age--;
  return String(Math.max(0, age)).padStart(2, "0");
}

export function parseMasaldoLine(line: string): ParsedMasaldoLine | undefined {
  const cardMatch = line.match(/(\d{16})[|/](\d{2})[|/](\d{2,4})[|/](\d{3})/);
  if (!cardMatch) return undefined;
  const [fullCard, card, month, yearRaw, cvv] = cardMatch;
  const yy = yearRaw!.length === 4 ? yearRaw!.slice(2) : yearRaw!;
  const rfcMatch = line.match(/\b([A-ZÁÉÍÓÚÑ&]{4}\d{6}[A-Z0-9]*)\b/i);
  if (!rfcMatch) return undefined;
  const birthDate = birthDateFromRfc(rfcMatch[1]!);
  if (!birthDate) return undefined;
  const age = ageFromBirthDate(birthDate);
  const rest = line.replace(fullCard, "").replace(rfcMatch[0], "");
  const cpMatch = rest.match(/\b(\d{5})\b/);
  const postalCode = cpMatch?.[1] ?? "86250";
  const name = rest
    .replace(cpMatch?.[0] ?? "", "")
    .replace(/^[\s|/]+/, "")
    .replace(/^LIVE\b[\s|/]*/i, "")
    .trim();
  return {
    card: card!,
    expiry: `${month}/${yy}`,
    cvv: cvv!,
    birthDate,
    age,
    postalCode,
    rfc: rfcMatch[1]!,
    ...(name ? { cardholderName: name } : {}),
  };
}

/** Parses saldo-only input, retaining optional metadata for the final result. */
export function parseSaldoLine(line: string): ParsedSaldoLine | undefined {
  const bare = line.trim();
  if (/^\d{16}$/.test(bare)) return { card: bare };

  const match = bare.match(/^(\d{16})[|/](\d{2})[|/](\d{2,4})[|/](\d{3})(.*)$/);
  if (!match) return undefined;
  const [, card, month, rawYear, cvv, tail] = match;
  const year = rawYear!.length === 4 ? rawYear!.slice(2) : rawYear!;
  const rest = (tail ?? "").replace(/^[|/\s]+/, "").trim();
  const rfcMatch = rest.match(/\b([A-ZÁÉÍÓÚÑ&]{4}\d{6}[A-Z0-9]*)\b/i);
  const rfc = rfcMatch?.[1];
  const birthDate = rfc ? birthDateFromRfc(rfc) : undefined;
  const cpMatch = rest.match(/\b(\d{5})\b/);
  const postalCode = cpMatch?.[1];
  const name = rest
    .replace(rfcMatch?.[0] ?? "", "")
    .replace(cpMatch?.[0] ?? "", "")
    .replace(/^LIVE\b[\s|/]*/i, "")
    .replace(/^[\s|/]+/, "")
    .trim();
  return {
    card: card!,
    expiry: `${month}/${year}`,
    cvv: cvv!,
    ...(rfc ? { rfc, birthDate, age: birthDate ? ageFromBirthDate(birthDate) : undefined } : {}),
    ...(postalCode ? { postalCode } : {}),
    ...(name ? { cardholderName: name } : {}),
  };
}