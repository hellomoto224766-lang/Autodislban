import { Client } from "ssh2";
import { createHash } from "node:crypto";
import { logger } from "../lib/logger";

export interface IonosPersonEnrichment {
  curp: string;
  birthDate?: string;
  age?: number;
  address?: string;
  postalCode?: string;
}

export interface IonosCurpLookup {
  rfcPrefix: string;
  status: "found" | "not_found" | "ambiguous";
  curp?: string;
}

export interface IonosNameLookup {
  fullName: string;
  status: "found" | "not_found" | "unavailable";
  person: IonosPersonEnrichment | null;
}

interface CandidateRow {
  cve?: string | null;
  edad?: number | null;
  nombre?: string | null;
  paterno?: string | null;
  materno?: string | null;
  fecnac?: string | null;
  calle?: string | null;
  int?: string | null;
  ext?: string | null;
  colonia?: string | null;
  cp?: string | null;
  e?: string | null;
  d?: string | null;
  m?: string | null;
  l?: string | null;
  curp?: string | null;
}

const QUERY_TIMEOUT_MS = 8_000;
const NAME_QUERY_TIMEOUT_MS = 180_000;
const MAX_OUTPUT_BYTES = 256 * 1024;

export function normalizePersonName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9Ñ]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function comparableName(value: string): string {
  return normalizePersonName(value)
    .split(" ")
    .filter(Boolean)
    .sort()
    .join(" ");
}

function rowFullName(row: CandidateRow): string {
  return [row.nombre, row.paterno, row.materno]
    .filter((part): part is string => typeof part === "string" && part.trim() !== "")
    .join(" ");
}

function cleanPart(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned || undefined;
}

function formatAddress(row: CandidateRow): string | undefined {
  const street = [
    cleanPart(row.calle),
    cleanPart(row.ext) ? `EXT ${cleanPart(row.ext)}` : undefined,
    cleanPart(row.int) ? `INT ${cleanPart(row.int)}` : undefined,
  ].filter(Boolean).join(" ");
  const locality = [
    cleanPart(row.colonia),
    cleanPart(row.l),
    cleanPart(row.m),
    cleanPart(row.d),
    cleanPart(row.e),
  ].filter(Boolean).join(", ");
  return [street, locality].filter(Boolean).join(", ") || undefined;
}

export function selectUniquePersonMatch(
  rows: CandidateRow[],
  fullName: string,
): IonosPersonEnrichment | null {
  const expected = comparableName(fullName);
  if (!expected) return null;

  const matches = rows.filter((row) => comparableName(rowFullName(row)) === expected);
  if (matches.length !== 1) return null;

  const row = matches[0]!;
  const curp = cleanPart(row.curp);
  if (!curp) return null;

  return {
    curp,
    birthDate: cleanPart(row.fecnac),
    age: typeof row.edad === "number" && Number.isFinite(row.edad) ? row.edad : undefined,
    address: formatAddress(row),
    postalCode: cleanPart(row.cp),
  };
}

export function selectFirstPersonMatch(
  rows: CandidateRow[],
  fullName: string,
): IonosPersonEnrichment | null {
  const expected = comparableName(fullName);
  if (!expected) return null;

  const row = rows.find(
    (candidate) =>
      comparableName(rowFullName(candidate)) === expected &&
      Boolean(cleanPart(candidate.curp)),
  );
  if (!row) return null;

  return {
    curp: cleanPart(row.curp)!,
    birthDate: cleanPart(row.fecnac),
    age: typeof row.edad === "number" && Number.isFinite(row.edad) ? row.edad : undefined,
    address: formatAddress(row),
    postalCode: cleanPart(row.cp),
  };
}

function requiredSshConfig(): {
  host: string;
  port: number;
  username: string;
  password: string;
  hostFingerprints: Set<string>;
} | null {
  const host = process.env["IONOS_SSH_HOST"]?.trim();
  const username = process.env["IONOS_SSH_USERNAME"]?.trim();
  const password = process.env["IONOS_SSH_PASSWORD"];
  const hostFingerprints = new Set(
    (process.env["IONOS_SSH_HOST_FINGERPRINT"] ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const port = Number(process.env["IONOS_SSH_PORT"] ?? "22");
  if (
    !host ||
    !username ||
    !password ||
    hostFingerprints.size === 0 ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    return null;
  }
  return { host, port, username, password, hostFingerprints };
}

async function fetchCandidates(rfcPrefix: string): Promise<CandidateRow[]> {
  const ssh = requiredSshConfig();
  if (!ssh) return [];

  const dbPath = process.env["IONOS_SQLITE_PATH"]?.trim() || "/opt/registro_bot/data/datos.db";
  const payload = Buffer.from(JSON.stringify({ dbPath, rfcPrefix }), "utf8").toString("base64");
  const script = [
    "import base64,json,sqlite3",
    `p=json.loads(base64.b64decode("${payload}"))`,
    'con=sqlite3.connect("file:"+p["dbPath"]+"?mode=ro",uri=True,timeout=3)',
    "con.execute('PRAGMA query_only=ON')",
    "con.execute('PRAGMA case_sensitive_like=ON')",
    'cols="cve,edad,nombre,paterno,materno,fecnac,calle,int,ext,colonia,cp,e,d,m,l,curp"',
    'rows=con.execute("SELECT "+cols+" FROM datos WHERE curp LIKE ? ORDER BY rowid ASC LIMIT 25",(p["rfcPrefix"]+"%",)).fetchall()',
    'print(json.dumps([dict(zip(cols.split(","),row)) for row in rows],ensure_ascii=False))',
    "con.close()",
  ].join("\n");

  return new Promise<CandidateRow[]>((resolve, reject) => {
    const client = new Client();
    const { hostFingerprints, ...connection } = ssh;
    let settled = false;
    const finish = (error?: Error, rows: CandidateRow[] = []) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.end();
      if (error) reject(error);
      else resolve(rows);
    };
    const timer = setTimeout(
      () => finish(new Error("IONOS enrichment query timed out")),
      QUERY_TIMEOUT_MS,
    );

    client
      .on("ready", () => {
        client.exec("python3 -", (error, stream) => {
          if (error) return finish(error);
          let stdout = "";
          let stderr = "";
          stream
            .on("data", (chunk: Buffer) => {
              if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString("utf8");
            })
            .stderr.on("data", (chunk: Buffer) => {
              if (stderr.length < 8_192) stderr += chunk.toString("utf8");
            });
          stream.on("close", (code: number | undefined) => {
            if (code !== 0) return finish(new Error(`Remote SQLite query failed (${code}): ${stderr.trim()}`));
            try {
              const parsed: unknown = JSON.parse(stdout);
              finish(undefined, Array.isArray(parsed) ? parsed as CandidateRow[] : []);
            } catch {
              finish(new Error("Remote SQLite query returned invalid JSON"));
            }
          });
          stream.end(script);
        });
      })
      .on("error", (error) => finish(error))
      .connect({
        ...connection,
        readyTimeout: 5_000,
        hostVerifier: (key: Buffer) => {
          const fingerprint = `SHA256:${createHash("sha256")
            .update(key)
            .digest("base64")
            .replace(/=+$/, "")}`;
          return hostFingerprints.has(fingerprint);
        },
      });
  });
}

async function fetchCandidatesByNames(fullNames: string[]): Promise<CandidateRow[]> {
  const ssh = requiredSshConfig();
  if (!ssh) return [];

  const dbPath = process.env["IONOS_SQLITE_PATH"]?.trim() || "/opt/registro_bot/data/datos.db";
  const queries = fullNames.map((fullName) => {
    const tokens = normalizePersonName(fullName).split(" ").filter(Boolean);
    const variants: string[][] = [];
    if (tokens.length >= 3) {
      variants.push([
        tokens.slice(0, -2).join(" "),
        tokens.at(-2)!,
        tokens.at(-1)!,
      ]);
      variants.push([
        tokens.slice(2).join(" "),
        tokens[0]!,
        tokens[1]!,
      ]);
    } else if (tokens.length === 2) {
      variants.push([tokens[0]!, tokens[1]!, ""]);
    }
    return {
      expected: tokens.slice().sort().join(" "),
      variants,
    };
  }).filter((query) => query.variants.length > 0);
  if (queries.length === 0) return [];
  const payload = Buffer.from(JSON.stringify({ dbPath, queries }), "utf8").toString("base64");
  const script = [
    "import base64,json,re,sqlite3,unicodedata",
    `p=json.loads(base64.b64decode("${payload}"))`,
    'con=sqlite3.connect("file:"+p["dbPath"]+"?mode=ro",uri=True,timeout=3)',
    'cols="cve,edad,nombre,paterno,materno,fecnac,calle,int,ext,colonia,cp,e,d,m,l,curp"',
    'variants=[v for q in p["queries"] for v in q["variants"]]',
    'con.execute("CREATE TEMP TABLE wanted(nombre TEXT,paterno TEXT,materno TEXT)")',
    'con.executemany("INSERT INTO wanted(nombre,paterno,materno) VALUES(?,?,?)",variants)',
    'con.execute("CREATE INDEX temp.wanted_name_idx ON wanted(nombre,paterno,materno)")',
    'wanted=set(q["expected"] for q in p["queries"])',
    "def norm(value):",
    " value=unicodedata.normalize('NFD',value or '')",
    " value=''.join(ch for ch in value if unicodedata.category(ch)!='Mn').upper()",
    " return ' '.join(re.sub(r'[^A-Z0-9Ñ]+',' ',value).split())",
    "out={}",
    'sql="SELECT "+",".join("d."+c for c in cols.split(","))+" FROM datos d JOIN wanted w ON d.nombre=w.nombre AND d.paterno=w.paterno AND COALESCE(d.materno,\'\')=w.materno ORDER BY d.rowid ASC"',
    "for row in con.execute(sql):",
    ' item=dict(zip(cols.split(","),row))',
    ' key=" ".join(sorted(norm(" ".join(str(item.get(k) or "") for k in ("nombre","paterno","materno"))).split()))',
    " if key in wanted and key not in out and item.get('curp'): out[key]=item",
    " if len(out)==len(wanted): break",
    "print(json.dumps(list(out.values()),ensure_ascii=False))",
    "con.close()",
  ].join("\n");

  return new Promise<CandidateRow[]>((resolve, reject) => {
    const client = new Client();
    const { hostFingerprints, ...connection } = ssh;
    let settled = false;
    const finish = (error?: Error, rows: CandidateRow[] = []) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.end();
      if (error) reject(error);
      else resolve(rows);
    };
    const timer = setTimeout(
      () => finish(new Error("IONOS name lookup timed out")),
      NAME_QUERY_TIMEOUT_MS,
    );

    client
      .on("ready", () => {
        client.exec("python3 -", (error, stream) => {
          if (error) return finish(error);
          let stdout = "";
          let stderr = "";
          stream
            .on("data", (chunk: Buffer) => {
              if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString("utf8");
            })
            .stderr.on("data", (chunk: Buffer) => {
              if (stderr.length < 8_192) stderr += chunk.toString("utf8");
            });
          stream.on("close", (code: number | undefined) => {
            if (code !== 0) {
              return finish(new Error(`Remote SQLite name query failed (${code}): ${stderr.trim()}`));
            }
            try {
              const parsed: unknown = JSON.parse(stdout);
              finish(undefined, Array.isArray(parsed) ? parsed as CandidateRow[] : []);
            } catch {
              finish(new Error("Remote SQLite name query returned invalid JSON"));
            }
          });
          stream.end(script);
        });
      })
      .on("error", (error) => finish(error))
      .connect({
        ...connection,
        readyTimeout: 5_000,
        hostVerifier: (key: Buffer) => {
          const fingerprint = `SHA256:${createHash("sha256")
            .update(key)
            .digest("base64")
            .replace(/=+$/, "")}`;
          return hostFingerprints.has(fingerprint);
        },
      });
  });
}

export async function lookupIonosPerson(
  fullName: string | undefined,
  rfc: string | undefined,
): Promise<IonosPersonEnrichment | null> {
  const rfcPrefix = (rfc ?? "").toUpperCase().replace(/[^A-Z0-9Ñ&]/g, "").slice(0, 10);
  if (!fullName || rfcPrefix.length !== 10) return null;

  try {
    const rows = await fetchCandidates(rfcPrefix);
    return selectUniquePersonMatch(rows, fullName);
  } catch (error) {
    logger.warn({ err: error }, "IONOS person enrichment unavailable");
    return null;
  }
}

export function selectFirstPostalCode(
  rows: Array<{ cp?: string | null }>,
): string | null {
  const postalCode = cleanPart(rows[0]?.cp);
  return postalCode && /^\d{5}$/.test(postalCode) ? postalCode : null;
}

export async function lookupIonosPostalCode(
  rfc: string | undefined,
  fallbackPostalCode: string,
): Promise<string> {
  const rfcPrefix = (rfc ?? "").toUpperCase().replace(/[^A-Z0-9Ñ&]/g, "").slice(0, 10);
  if (rfcPrefix.length !== 10) return fallbackPostalCode;

  try {
    const postalCode = selectFirstPostalCode(await fetchCandidates(rfcPrefix));
    return postalCode ?? fallbackPostalCode;
  } catch (error) {
    logger.warn({ err: error, rfcPrefix }, "IONOS postal-code lookup unavailable");
    return fallbackPostalCode;
  }
}

export async function lookupIonosPersonByName(
  fullName: string | undefined,
): Promise<IonosPersonEnrichment | null> {
  if (!fullName || normalizePersonName(fullName).split(" ").length < 2) return null;
  const [result] = await lookupIonosPeopleByNames([fullName]);
  return result?.person ?? null;
}

export async function lookupIonosPeopleByNames(
  fullNames: string[],
): Promise<IonosNameLookup[]> {
  try {
    const rows = await fetchCandidatesByNames(fullNames);
    return fullNames.map((fullName) => {
      const person = selectFirstPersonMatch(rows, fullName);
      return {
        fullName,
        status: person ? "found" : "not_found",
        person,
      };
    });
  } catch (error) {
    logger.warn({ err: error }, "IONOS batch person name lookup unavailable");
    return fullNames.map((fullName) => ({
      fullName,
      status: "unavailable",
      person: null,
    }));
  }
}

async function fetchCurpsByPrefixes(prefixes: string[]): Promise<Record<string, string[]>> {
  const ssh = requiredSshConfig();
  if (!ssh) return {};

  const dbPath = process.env["IONOS_SQLITE_PATH"]?.trim() || "/opt/registro_bot/data/datos.db";
  const payload = Buffer.from(JSON.stringify({ dbPath, prefixes }), "utf8").toString("base64");
  const script = [
    "import base64,json,sqlite3",
    `p=json.loads(base64.b64decode("${payload}"))`,
    'con=sqlite3.connect("file:"+p["dbPath"]+"?mode=ro",uri=True,timeout=3)',
    "con.execute('PRAGMA query_only=ON')",
    "con.execute('PRAGMA case_sensitive_like=ON')",
    "out={}",
    "for prefix in p['prefixes']:",
    " rows=con.execute('SELECT DISTINCT curp FROM datos WHERE curp LIKE ? LIMIT 3',(prefix+'%',)).fetchall()",
    " out[prefix]=[row[0] for row in rows if row[0]]",
    "print(json.dumps(out,ensure_ascii=False))",
    "con.close()",
  ].join("\n");

  return new Promise<Record<string, string[]>>((resolve, reject) => {
    const client = new Client();
    const { hostFingerprints, ...connection } = ssh;
    let settled = false;
    const finish = (error?: Error, result: Record<string, string[]> = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.end();
      if (error) reject(error);
      else resolve(result);
    };
    const timer = setTimeout(
      () => finish(new Error("IONOS batch CURP query timed out")),
      QUERY_TIMEOUT_MS,
    );

    client
      .on("ready", () => {
        client.exec("python3 -", (error, stream) => {
          if (error) return finish(error);
          let stdout = "";
          let stderr = "";
          stream
            .on("data", (chunk: Buffer) => {
              if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString("utf8");
            })
            .stderr.on("data", (chunk: Buffer) => {
              if (stderr.length < 8_192) stderr += chunk.toString("utf8");
            });
          stream.on("close", (code: number | undefined) => {
            if (code !== 0) {
              return finish(new Error(`Remote SQLite CURP query failed (${code}): ${stderr.trim()}`));
            }
            try {
              const parsed: unknown = JSON.parse(stdout);
              finish(
                undefined,
                parsed && typeof parsed === "object"
                  ? parsed as Record<string, string[]>
                  : {},
              );
            } catch {
              finish(new Error("Remote SQLite CURP query returned invalid JSON"));
            }
          });
          stream.end(script);
        });
      })
      .on("error", (error) => finish(error))
      .connect({
        ...connection,
        readyTimeout: 5_000,
        hostVerifier: (key: Buffer) => {
          const fingerprint = `SHA256:${createHash("sha256")
            .update(key)
            .digest("base64")
            .replace(/=+$/, "")}`;
          return hostFingerprints.has(fingerprint);
        },
      });
  });
}

export async function lookupIonosCurps(
  prefixes: string[],
): Promise<IonosCurpLookup[]> {
  const normalized = [...new Set(
    prefixes.map((value) => value.toUpperCase().replace(/[^A-Z0-9Ñ&]/g, "")),
  )].filter((value) => /^[A-ZÑ&]{4}\d{6}$/.test(value));
  if (normalized.length === 0) return [];

  try {
    const rows = await fetchCurpsByPrefixes(normalized);
    return normalized.map((rfcPrefix) => {
      const curps = [...new Set(rows[rfcPrefix] ?? [])];
      if (curps.length === 1) {
        return { rfcPrefix, status: "found", curp: curps[0] };
      }
      return {
        rfcPrefix,
        status: curps.length === 0 ? "not_found" : "ambiguous",
      };
    });
  } catch (error) {
    logger.warn({ err: error }, "IONOS batch CURP lookup unavailable");
    return normalized.map((rfcPrefix) => ({ rfcPrefix, status: "not_found" }));
  }
}