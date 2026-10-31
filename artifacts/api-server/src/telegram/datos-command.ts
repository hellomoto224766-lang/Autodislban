import type {
  IonosCurpLookup,
  IonosNameLookup,
  IonosPersonEnrichment,
} from "../services/ionos-enrichment";

export interface DatosQuery {
  fullName: string;
  rfcPrefix: string;
}

export interface CurpNameQuery {
  fullName: string;
}

const PERSON_ID_PATTERN =
  /(?:^|[^A-ZÑ&0-9])([A-ZÑ&]{4}(?:[\s._/-]*\d){6}(?:(?:[\s._/-]*[A-Z0-9]){3})?)(?=$|[^A-ZÑ&0-9])/i;

const RFC_SEARCH_PATTERN =
  /(?:^|[^A-ZÑ&0-9])([A-ZÑ&]{4}(?:[\s._/-]*\d){6}(?:(?:[\s._/-]*[A-Z0-9]){3})?)(?=$|[^A-ZÑ&0-9])/gi;

const NAME_WORD_PATTERN = /^[A-ZÁÉÍÓÚÜÑ]+(?:['’-][A-ZÁÉÍÓÚÜÑ]+)*$/i;

function cleanPersonName(value: string): string | null {
  const normalized = value
    .replace(/[_*`[\]{}()<>]/g, " ")
    .replace(/[|,;:=]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:hola|buenas?|por\s+favor)\b[\s,;:-]*/i, "")
    .replace(
      /^(?:(?:quiero|quisiera|necesito)\s+)?(?:consultar|buscar|encontrar|obtener|ver)\s+(?:(?:los?|sus?)\s+)?(?:datos\s+)?(?:de|del|a)?\s*/i,
      "",
    )
    .replace(/^(?:datos\s+(?:de|del)?|persona|titular)\s*/i, "")
    .replace(/\b(?:con|y)(?:\s+(?:el\s+)?(?:curp|rfc))?\s*$/i, "")
    .trim();
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.some((word) => !NAME_WORD_PATTERN.test(word))) {
    return null;
  }
  return words.join(" ");
}

export function parseDatosQuery(value: string): DatosQuery | null {
  const normalized = value.trim();
  const idMatch = PERSON_ID_PATTERN.exec(normalized);
  if (!idMatch) return null;

  const identifier = idMatch[1]!.replace(/[\s._/-]/g, "").toUpperCase();
  if (![10, 13].includes(identifier.length)) return null;
  const rfcPrefix = identifier.slice(0, 10);

  const withoutIdentifier =
    normalized.slice(0, idMatch.index) +
    " " +
    normalized.slice(idMatch.index + idMatch[0].length);

  // Preferir una etiqueta explícita. Funciona sin importar si el nombre aparece
  // antes o después del RFC y evita conservar texto introductorio.
  const labeledName = withoutIdentifier.match(
    /\bnombre(?:\s+completo)?(?:\s+es)?\s*[:=\-]?\s*([A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ'’\-\s]+?)(?=\s*(?:\b(?:curp|rfc|datos|fecha|domicilio|direcci[oó]n)\b|[|;\n]|$))/i,
  )?.[1];

  // Los reportes de consulta identifican al titular con 👤, sin una etiqueta
  // textual. Tomar únicamente esa línea evita mezclar tarjeta, edad y saldo.
  const emojiName = withoutIdentifier.match(
    /(?:^|\n)\s*👤\s*(?:nombre(?:\s+completo)?\s*[:=\-]?\s*)?([A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ'’\-\s]+?)\s*(?=\n|$)/i,
  )?.[1];

  const fallbackName = withoutIdentifier
    .replace(/\b(?:mi|el|la)?\s*(?:curp|rfc)(?:\s+(?:es|n[uú]mero))?\b/gi, " ")
    .replace(/\b(?:mi|el|la)?\s*nombre(?:\s+completo)?(?:\s+es)?\b/gi, " ")
    .replace(/\s+/g, " ");
  const fullName = cleanPersonName(labeledName ?? emojiName ?? fallbackName);
  if (!fullName) return null;
  return { fullName, rfcPrefix };
}

export function parseCurpNameQuery(value: string): CurpNameQuery | null {
  if (PERSON_ID_PATTERN.test(value)) return null;
  const withoutLabels = value
    .replace(/\b(?:buscar|consultar|encontrar|obtener)\s+(?:el\s+)?curp\s+(?:de|del)?\s*/gi, " ")
    .replace(/\b(?:curp|nombre(?:\s+completo)?)\s*[:=\-]?\s*/gi, " ");
  const fullName = cleanPersonName(withoutLabels);
  return fullName ? { fullName } : null;
}

export function formatDatosResult(
  fullName: string,
  person: IonosPersonEnrichment,
): string {
  return [
    "🔎 Datos encontrados",
    "",
    `👤 Nombre: ${fullName.trim().replace(/\s+/g, " ").toUpperCase()}`,
    `🪪 CURP: ${person.curp}`,
    person.birthDate ? `🎂 Fecha de nacimiento: ${person.birthDate}` : null,
    person.age !== undefined ? `🎈 Edad: ${person.age} años` : null,
    person.address ? `🏠 Domicilio: ${person.address}` : null,
    person.postalCode ? `📮 Código postal: ${person.postalCode}` : null,
  ].filter((line): line is string => line !== null).join("\n");
}

export const MAX_CURP_BATCH = 50;

export function parseCurpNameQueries(value: string): CurpNameQuery[] | null {
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0 || lines.length > MAX_CURP_BATCH) return null;

  const queries = lines.map(parseCurpNameQuery);
  if (queries.some((query) => query === null)) return null;
  return queries as CurpNameQuery[];
}

export function parseCurpPrefixes(value: string): string[] | null {
  const prefixes: string[] = [];
  RFC_SEARCH_PATTERN.lastIndex = 0;
  for (const match of value.matchAll(RFC_SEARCH_PATTERN)) {
    const identifier = match[1]!.replace(/[\s._/-]/g, "").toUpperCase();
    if (![10, 13].includes(identifier.length)) continue;
    prefixes.push(identifier.slice(0, 10));
    if (prefixes.length > MAX_CURP_BATCH) return null;
  }
  if (prefixes.length === 0) return null;
  return [...new Set(prefixes)];
}

export function formatCurpResults(results: IonosCurpLookup[]): string {
  return [
    "🔎 Resultados RFC → CURP",
    "",
    ...results.map((result) => {
      if (result.status === "found") return `✅ ${result.rfcPrefix} → ${result.curp}`;
      if (result.status === "ambiguous") return `⚠️ ${result.rfcPrefix} → varias coincidencias`;
      return `❌ ${result.rfcPrefix} → no encontrado`;
    }),
  ].join("\n");
}

export function formatCurpNameResult(
  fullName: string,
  person: IonosPersonEnrichment,
): string {
  return [
    "🔎 CURP encontrado",
    "",
    `👤 Nombre: ${fullName.trim().replace(/\s+/g, " ").toUpperCase()}`,
    `🪪 CURP: ${person.curp}`,
  ].join("\n");
}

export function formatCurpNameResults(
  results: IonosNameLookup[],
): string {
  return results.map(({ person, status }) => {
    if (status === "unavailable") return "NO DISPONIBLE";
    return person?.curp ?? "NO ENCONTRADO";
  }).join("\n");
}