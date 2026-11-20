import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  Router,
  type IRouter,
  type Request,
  type Response,
} from "express";
import { rotateNumbers } from "../services/outgoing-lines";
import { and, desc, eq } from "drizzle-orm";
import { db, authorizedUsersTable, callLogsTable, type CallLog } from "@workspace/db";
import { bot } from "../telegram/bot";
import { config } from "../lib/config";
import { logger } from "../lib/logger";
import { decryptField, encryptField } from "../lib/crypto";
import {
  deductUserCredits,
  getUserDefaultClave,
  getUserCredits,
  isAdmin as isAdminUser,
  isAuthorized,
  refundUserCredits,
  updateUserUsername,
} from "../services/access";
import {
  getFixedNewClave,
  getFixedNip,
  getIvrAccessCode,
  getTwilioFromNumbers,
} from "../services/config-store";
import {
  reserveWebCall,
  startReservedWebCall,
  NoLineConfiguredError,
} from "../services/calls";
import { initialClaveState } from "../twilio/clave";
import { formatBalanceMessage } from "../services/balance";
import { isCardBlocked } from "../telegram/bot";
import { lookupIonosPostalCode } from "../services/ionos-enrichment";

const router: IRouter = Router();

const SESSION_COOKIE = "web_session";
const LOGIN_STATE_COOKIE = "web_login_state";
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const TELEGRAM_AUTH_MAX_AGE_SECONDS = 24 * 60 * 60;
const SALDO_COST = 0.1;
const CLAVE_COST = 1;
const COMBO_COST = CLAVE_COST + SALDO_COST;
const MAX_BATCH_SIZE = 25;
const FIXED_CLAVE_PHONE = "9992747727";

type WebSession = { userId: string; expiresAt: number };

interface ParsedCombo {
  card: string;
  expiry: string;
  expiryForIvr: string;
  cvv: string;
  birthDate: string;
  birthDateForIvr: string;
  age: string;
  postalCode: string;
  rfc: string;
}

interface WebCall {
  id: number;
  type: string;
  status: string;
  cardLast4: string | null;
  createdAt: string;
  phase: string | null;
  result: string | null;
  failReason: string | null;
  recordingAvailable: boolean;
  recordingUrl: string | null;
  durationSeconds: number | null;
}

function isAdminId(userId: string): boolean {
  return isAdminUser(userId);
}

function encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function decode(value: string): string | null {
  try {
    return Buffer.from(value, "base64url").toString("utf8");
  } catch {
    return null;
  }
}

function signSession(payload: string): string {
  return createHmac("sha256", config.sessionSecret).update(payload).digest("base64url");
}

function createSession(userId: string): string {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const payload = `${userId}.${expiresAt}`;
  return `${encode(payload)}.${signSession(payload)}`;
}

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function readSession(req: Request): WebSession | null {
  const cookie = readCookie(req, SESSION_COOKIE);
  if (!cookie) return null;
  const [encodedPayload, signature] = cookie.split(".");
  if (!encodedPayload || !signature) return null;
  const payload = decode(encodedPayload);
  if (!payload) return null;
  const expected = signSession(payload);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    return null;
  }
  const match = payload.match(/^(\d+)\.(\d+)$/);
  if (!match) return null;
  const expiresAt = Number(match[2]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) {
    return null;
  }
  return { userId: match[1]!, expiresAt };
}

function setSessionCookie(res: Response, value: string, maxAge: number): void {
  const secure = process.env["NODE_ENV"] === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax${secure}`,
  );
}

function signLoginState(payload: string): string {
  return createHmac("sha256", config.sessionSecret).update(`login:${payload}`).digest("base64url");
}

function createLoginState(): { state: string; cookie: string } {
  const state = randomBytes(24).toString("base64url");
  const expiresAt = Math.floor(Date.now() / 1000) + 10 * 60;
  const payload = `${state}.${expiresAt}`;
  return { state, cookie: `${encode(payload)}.${signLoginState(payload)}` };
}

function setLoginStateCookie(res: Response, value: string, maxAge: number): void {
  const secure = process.env["NODE_ENV"] === "production" ? "; Secure" : "";
  res.append(
    "Set-Cookie",
    `${LOGIN_STATE_COOKIE}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax${secure}`,
  );
}

function consumeLoginState(req: Request, res: Response, requestedState: unknown): boolean {
  const state = safeString(requestedState);
  const cookie = readCookie(req, LOGIN_STATE_COOKIE);
  setLoginStateCookie(res, "", 0);
  if (!state || !cookie) return false;
  const [encodedPayload, signature] = cookie.split(".");
  if (!encodedPayload || !signature) return false;
  const payload = decode(encodedPayload);
  if (!payload) return false;
  const expected = signLoginState(payload);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) {
    return false;
  }
  const match = payload.match(/^([A-Za-z0-9_-]{32})\.(\d+)$/);
  if (!match || Number(match[2]) <= Math.floor(Date.now() / 1000)) return false;
  const requestedBuffer = Buffer.from(state);
  const storedBuffer = Buffer.from(match[1]!);
  return requestedBuffer.length === storedBuffer.length && timingSafeEqual(requestedBuffer, storedBuffer);
}

async function requireWebUser(req: Request, res: Response): Promise<string | null> {
  const session = readSession(req);
  if (!session) {
    res.status(401).json({ error: "Sesión no válida o expirada." });
    return null;
  }
  // La sesión no sustituye la lista vigente: quitar a alguien en Telegram debe
  // bloquear también su acceso web en la siguiente petición, no al expirar la cookie.
  if (!(await isAuthorized(session.userId))) {
    setSessionCookie(res, "", 0);
    res.status(403).json({ error: "Tu usuario ya no está autorizado." });
    return null;
  }
  return session.userId;
}

function queryString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

function safeString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeCard(value: unknown): string | null {
  const card = safeString(value).replace(/\D/g, "");
  return /^\d{16}$/.test(card) ? card : null;
}

function normalizeExpiry(value: unknown): { display: string; ivr: string } | null {
  const digits = safeString(value).replace(/\D/g, "");
  if (digits.length !== 4 && digits.length !== 6) return null;
  const month = Number(digits.slice(0, 2));
  if (month < 1 || month > 12) return null;
  const year = digits.length === 6 ? digits.slice(2, 4) : digits.slice(2);
  if (!/^\d{2}$/.test(year)) return null;
  return { display: `${String(month).padStart(2, "0")}/${year}`, ivr: `${String(month).padStart(2, "0")}${year}` };
}

function birthDateFromRfc(rfc: string): string | null {
  const match = rfc.match(/^[A-ZÁÉÍÓÚÑ&]{4}(\d{2})(\d{2})(\d{2})/i);
  if (!match) return null;
  const [, yy, mm, dd] = match;
  const year = Number(yy) >= 25 ? `19${yy}` : `20${yy}`;
  return `${dd}/${mm}/${year}`;
}

function ageFromBirthDate(value: string): string {
  const [day, month, year] = value.split("/").map(Number) as [number, number, number];
  const now = new Date();
  let age = now.getFullYear() - year;
  if (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day)) {
    age--;
  }
  return String(Math.max(0, age)).padStart(2, "0");
}

function parseComboValues(
  input: Record<string, unknown>,
): { parsed: ParsedCombo } | { error: string } {
  const card = normalizeCard(input["card"]);
  const expiry = normalizeExpiry(input["expiry"]);
  const cvv = safeString(input["cvv"]).replace(/\D/g, "");
  const rfc = safeString(input["rfc"]).toUpperCase();
  const birthDate = birthDateFromRfc(rfc);
  const postalCode = safeString(input["postalCode"]) || "86250";

  if (!card) return { error: "La tarjeta debe tener 16 dígitos." };
  if (!expiry) return { error: "El vencimiento debe tener formato MM/AA." };
  if (!/^\d{3}$/.test(cvv)) return { error: "El CVV debe tener 3 dígitos." };
  if (!/^[A-ZÁÉÍÓÚÑ&]{4}\d{6}[A-Z0-9]*$/.test(rfc) || !birthDate) {
    return { error: "El RFC/CURP no tiene un formato válido." };
  }
  if (!/^\d{5}$/.test(postalCode)) return { error: "El código postal debe tener 5 dígitos." };

  const [day, month, year] = birthDate.split("/") as [string, string, string];
  return {
    parsed: {
      card,
      expiry: expiry.display,
      expiryForIvr: expiry.ivr,
      cvv,
      birthDate,
      birthDateForIvr: `${day}${month}${year}`,
      age: ageFromBirthDate(birthDate),
      postalCode,
      rfc,
    },
  };
}

function parseComboLine(line: string): { parsed: ParsedCombo } | { error: string } {
  const match = line.match(/(\d{16})\s*[|/]\s*(\d{2})\s*[|/]\s*(\d{2,4})\s*[|/]\s*(\d{3})/);
  if (!match) return { error: "Formato esperado: tarjeta/mm/aa/CVV RFC [CP]." };
  const [, card, month, rawYear, cvv] = match;
  const rfcMatch = line.match(/\b([A-ZÁÉÍÓÚÑ&]{4}\d{6}[A-Z0-9]*)\b/i);
  if (!rfcMatch) return { error: "Falta el RFC/CURP." };
  const postalMatch = line.replace(card!, "").replace(rfcMatch[0], "").match(/\b(\d{5})\b/);
  return parseComboValues({
    card,
    expiry: `${month}/${rawYear!.length === 4 ? rawYear!.slice(2) : rawYear}`,
    cvv,
    rfc: rfcMatch[1],
    postalCode: postalMatch?.[1] ?? "86250",
  });
}

function parseSaldoLine(line: string): string | null {
  return normalizeCard(line);
}

function stateOf(log: CallLog): Record<string, unknown> {
  return (log.questionState ?? {}) as Record<string, unknown>;
}

function serializeCall(log: CallLog): WebCall {
  const state = stateOf(log);
  const rawBalance = typeof state["balanceText"] === "string" ? state["balanceText"] : null;
  const rawStatus = log.status;
  const status = rawStatus === "initiated" ? "processing" : rawStatus;
  const balanceWasNotRecognized =
    rawStatus === "completed" && log.callType === "saldo" && !rawBalance;
  const rawDuration = log.recordingDurationSec ? Number(log.recordingDurationSec) : null;
  const canPlay = Boolean(log.recordingUrl) && log.callType === "saldo";

  return {
    id: log.id,
    type: log.callType,
    status,
    cardLast4: log.cardLast4,
    createdAt: log.createdAt.toISOString(),
    phase: typeof state["phase"] === "string" ? state["phase"] : null,
    result: rawBalance ? formatBalanceMessage(rawBalance) : null,
    failReason: typeof state["failReason"] === "string"
      ? state["failReason"]
      : balanceWasNotRecognized
        ? "balance_not_recognized"
        : null,
    recordingAvailable: canPlay,
    recordingUrl: canPlay ? `/api/web/calls/${log.id}/audio` : null,
    durationSeconds: Number.isFinite(rawDuration) ? rawDuration : null,
  };
}

export const webTestHelpers = { serializeCall };

async function findLogBySid(callSid: string): Promise<CallLog | undefined> {
  const rows = await db
    .select()
    .from(callLogsTable)
    .where(eq(callLogsTable.callSid, callSid))
    .limit(1);
  return rows[0];
}

async function getOwnedLog(userId: string, id: number): Promise<CallLog | undefined> {
  const rows = await db
    .select()
    .from(callLogsTable)
    .where(and(eq(callLogsTable.id, id), eq(callLogsTable.telegramUserId, userId)))
    .limit(1);
  return rows[0];
}

async function effectiveSaldoClave(userId: string): Promise<string | null> {
  const [personal, global] = await Promise.all([
    getUserDefaultClave(userId),
    getIvrAccessCode(),
  ]);
  return (personal ? decryptField(personal) : null) ?? global ?? config.ivrAccessCode ?? null;
}

async function getFromNumbers(): Promise<string[]> {
  const numbers = await getTwilioFromNumbers();
  return rotateNumbers(numbers.length > 0 ? numbers : [config.twilio.phoneNumber]);
}

async function prepareClave(userId: string): Promise<{ nip: string; newClave: string } | null> {
  const [nip, fixedNewClave, personal] = await Promise.all([
    getFixedNip(),
    getFixedNewClave(),
    getUserDefaultClave(userId),
  ]);
  const newClave = personal ? (decryptField(personal) ?? fixedNewClave) : fixedNewClave;
  if (!nip || !newClave) return null;
  return { nip, newClave };
}

async function hasSuccessfulClave(cardLast4: string): Promise<boolean> {
  const rows = await db
    .select({ questionState: callLogsTable.questionState })
    .from(callLogsTable)
    .where(and(eq(callLogsTable.cardLast4, cardLast4), eq(callLogsTable.callType, "clave")))
    .orderBy(desc(callLogsTable.id))
    .limit(20);
  return rows.some((row) => {
    const state = (row.questionState ?? {}) as Record<string, unknown>;
    return state["succeeded"] === true;
  });
}

async function reserveSaldo(
  userId: string,
  card: string,
  webRequestId: string,
  fromNumber?: string,
): Promise<{ log: CallLog; created: boolean; fromNumber?: string }> {
  const reservation = await reserveWebCall({
    telegramUserId: userId,
    chatId: userId,
    extension: card,
    includeToken: true,
    callType: "saldo",
    fromNumber,
    webRequestId,
  });
  return { ...reservation, fromNumber };
}

async function reserveClaveSaldo(
  userId: string,
  entry: ParsedCombo,
  webRequestId: string,
  fromNumber?: string,
): Promise<{ log: CallLog; created: boolean; fromNumber?: string }> {
  const setup = await prepareClave(userId);
  if (!setup) throw new Error("NIP y clave fija no configurados.");
  const postalCode = await lookupIonosPostalCode(entry.rfc, entry.postalCode);
  const reservation = await reserveWebCall({
    telegramUserId: userId,
    chatId: userId,
    extension: entry.card,
    includeToken: true,
    callType: "clave",
    cardExpiry: entry.expiryForIvr,
    cardCvv: entry.cvv,
    cardNip: setup.nip,
    birthDate: entry.birthDateForIvr,
    age: entry.age,
    postalCode,
    phone: FIXED_CLAVE_PHONE,
    newClave: setup.newClave,
    fromNumber,
    webRequestId,
    initialQuestionState: {
      ...initialClaveState(),
      pendingSaldo: true,
      rfcForAdmin: encryptField(entry.rfc),
    } as unknown as Record<string, unknown>,
  });
  return { ...reservation, fromNumber };
}

async function startReservedCall(
  reservation: { log: CallLog; created: boolean; fromNumber?: string },
): Promise<CallLog> {
  if (!reservation.created) return reservation.log;
  const sid = await startReservedWebCall(reservation.log, reservation.fromNumber);
  const log = await findLogBySid(sid);
  if (!log) throw new Error("La llamada se inició pero no se pudo leer su registro.");
  return log;
}

function webRequestId(value: unknown): string | null {
  const key = safeString(value);
  return /^[A-Za-z0-9_-]{16,120}$/.test(key) ? key : null;
}

async function cancelWebReservation(logId: number, reason: string): Promise<void> {
  await db
    .update(callLogsTable)
    .set({
      status: "error",
      errorMessage: reason,
      extension: null,
      cardExpiry: null,
      cardCvv: null,
      cardNip: null,
      birthDate: null,
      age: null,
      postalCode: null,
      cardPhone: null,
      newClave: null,
    })
    .where(eq(callLogsTable.id, logId));
}

function handleLaunchError(res: Response, error: unknown): void {
  if (error instanceof NoLineConfiguredError) {
    res.status(503).json({ error: "No hay número de llamada configurado." });
    return;
  }
  logger.error({ error: String(error) }, "web call launch failed");
  res.status(502).json({ error: "No se pudo iniciar la llamada." });
}

function telegramAuthData(query: Request["query"]): { data: Record<string, string>; hash: string } | null {
  const data: Record<string, string> = {};
  let hash = "";
  for (const [key, value] of Object.entries(query)) {
    const stringValue = queryString(value);
    if (key === "hash") {
      hash = stringValue ?? "";
    } else if (key === "state") {
      // Estado local del navegador: Telegram no lo incluye al firmar el payload.
      continue;
    } else if (stringValue !== null) {
      data[key] = stringValue;
    }
  }
  return hash && data["id"] && data["auth_date"] ? { data, hash } : null;
}

function verifyTelegramAuth(query: Request["query"]): string | null {
  const auth = telegramAuthData(query);
  if (!auth) return null;
  const authDate = Number(auth.data["auth_date"]);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(authDate) || authDate > now + 300 || now - authDate > TELEGRAM_AUTH_MAX_AGE_SECONDS) {
    return null;
  }
  if (!/^\d+$/.test(auth.data["id"]!)) return null;
  const checkString = Object.keys(auth.data)
    .sort()
    .map((key) => `${key}=${auth.data[key]}`)
    .join("\n");
  const secretKey = createHash("sha256").update(config.telegram.botToken).digest();
  const expected = createHmac("sha256", secretKey).update(checkString).digest("hex");
  const actualBuffer = Buffer.from(auth.hash, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  if (
    actualBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(actualBuffer, expectedBuffer)
  ) {
    return null;
  }
  return auth.data["id"]!;
}

async function botUsername(): Promise<string> {
  const me = await bot.telegram.getMe();
  if (!me.username) throw new Error("El bot no tiene username configurado.");
  return me.username;
}

router.get("/web/auth/config", async (_req, res): Promise<void> => {
  try {
    const login = createLoginState();
    setLoginStateCookie(res, login.cookie, 10 * 60);
    res.json({ botUsername: await botUsername(), state: login.state });
  } catch (error) {
    logger.error({ error: String(error) }, "could not load Telegram login configuration");
    res.status(503).json({ error: "El acceso web no está disponible todavía." });
  }
});

router.get("/web/auth/telegram", async (req, res): Promise<void> => {
  if (!consumeLoginState(req, res, req.query["state"])) {
    res.redirect("/?auth_error=invalid");
    return;
  }
  const userId = verifyTelegramAuth(req.query);
  if (!userId) {
    res.redirect("/?auth_error=invalid");
    return;
  }
  if (!(await isAuthorized(userId))) {
    res.redirect("/?auth_error=unauthorized");
    return;
  }
  const username = queryString(req.query["username"]);
  if (username) void updateUserUsername(userId, username);
  setSessionCookie(res, createSession(userId), SESSION_MAX_AGE_SECONDS);
  res.redirect("/?auth=ok");
});

router.post("/web/auth/logout", (_req, res): void => {
  setSessionCookie(res, "", 0);
  res.status(204).end();
});

router.get("/web/me", async (req, res): Promise<void> => {
  const userId = await requireWebUser(req, res);
  if (!userId) return;
  const rows = await db
    .select({
      telegramUserId: authorizedUsersTable.telegramUserId,
      telegramUsername: authorizedUsersTable.telegramUsername,
      label: authorizedUsersTable.label,
      credits: authorizedUsersTable.credits,
    })
    .from(authorizedUsersTable)
    .where(eq(authorizedUsersTable.telegramUserId, userId))
    .limit(1);
  if (!rows[0]) {
    res.status(403).json({ error: "Tu usuario ya no está autorizado." });
    return;
  }
  res.json({
    userId: rows[0].telegramUserId,
    username: rows[0].telegramUsername,
    label: rows[0].label,
    credits: rows[0].credits,
    isAdmin: isAdminId(userId),
  });
});

router.get("/web/calls", async (req, res): Promise<void> => {
  const userId = await requireWebUser(req, res);
  if (!userId) return;
  const limitRaw = Number(queryString(req.query["limit"]) ?? "30");
  const limit = Number.isInteger(limitRaw) ? Math.min(Math.max(limitRaw, 1), 50) : 30;
  const rows = await db
    .select()
    .from(callLogsTable)
    .where(eq(callLogsTable.telegramUserId, userId))
    .orderBy(desc(callLogsTable.createdAt))
    .limit(limit);
  res.json({ calls: rows.map(serializeCall) });
});

router.get("/web/calls/:id", async (req, res): Promise<void> => {
  const userId = await requireWebUser(req, res);
  if (!userId) return;
  const id = Number(req.params["id"]);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Identificador de llamada inválido." });
    return;
  }
  const log = await getOwnedLog(userId, id);
  if (!log) {
    res.status(404).json({ error: "Llamada no encontrada." });
    return;
  }
  res.json({ call: serializeCall(log) });
});

router.get("/web/calls/:id/audio", async (req, res): Promise<void> => {
  const userId = await requireWebUser(req, res);
  if (!userId) return;
  const id = Number(req.params["id"]);
  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Identificador de llamada inválido." });
    return;
  }
  const log = await getOwnedLog(userId, id);
  if (!log || log.callType !== "saldo" || !log.recordingUrl) {
    res.status(404).json({ error: "La grabación todavía no está disponible." });
    return;
  }
  let recordingUrl: URL;
  try {
    recordingUrl = new URL(log.recordingUrl);
  } catch {
    res.status(404).json({ error: "Grabación no disponible." });
    return;
  }
  if (recordingUrl.hostname !== "api.twilio.com" && !recordingUrl.hostname.endsWith(".twilio.com")) {
    res.status(404).json({ error: "Grabación no disponible." });
    return;
  }
  const authHeader = `Basic ${Buffer.from(`${config.twilio.accountSid}:${config.twilio.authToken}`).toString("base64")}`;
  const upstream = await fetch(recordingUrl, { headers: { Authorization: authHeader } });
  if (!upstream.ok) {
    res.status(502).json({ error: "No se pudo cargar la grabación." });
    return;
  }
  const audio = Buffer.from(await upstream.arrayBuffer());
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Content-Length", String(audio.length));
  res.setHeader("Content-Disposition", `inline; filename="saldo-${log.cardLast4 ?? log.id}.mp3"`);
  res.send(audio);
});

router.post("/web/calls/saldo", async (req, res): Promise<void> => {
  const userId = await requireWebUser(req, res);
  if (!userId) return;
  const requestId = webRequestId(req.body?.requestId);
  if (!requestId) {
    res.status(400).json({ error: "La solicitud no tiene un identificador válido. Intentá nuevamente." });
    return;
  }
  const card = normalizeCard(req.body?.card);
  if (!card) {
    res.status(400).json({ error: "La tarjeta debe tener 16 dígitos." });
    return;
  }
  if (!(await effectiveSaldoClave(userId))) {
    res.status(400).json({ error: "No hay una clave de acceso configurada." });
    return;
  }
  let charged = false;
  try {
    const reservation = await reserveSaldo(userId, card, requestId);
    if (!reservation.created) {
      res.status(200).json({ call: serializeCall(reservation.log), credits: await getUserCredits(userId), duplicate: true });
      return;
    }
    const admin = isAdminId(userId);
    if (!admin && !(await deductUserCredits(userId, SALDO_COST))) {
      await cancelWebReservation(reservation.log.id, "insufficient_credits");
      res.status(402).json({ error: `Necesitás al menos ${SALDO_COST.toFixed(2)} créditos.` });
      return;
    }
    charged = !admin;
    const log = await startReservedCall(reservation);
    res.status(201).json({ call: serializeCall(log), credits: await getUserCredits(userId) });
  } catch (error) {
    if (charged) await refundUserCredits(userId, SALDO_COST);
    handleLaunchError(res, error);
  }
});

router.post("/web/calls/clave-saldo", async (req, res): Promise<void> => {
  const userId = await requireWebUser(req, res);
  if (!userId) return;
  const requestId = webRequestId(req.body?.requestId);
  if (!requestId) {
    res.status(400).json({ error: "La solicitud no tiene un identificador válido. Intentá nuevamente." });
    return;
  }
  const parsed = parseComboValues((req.body ?? {}) as Record<string, unknown>);
  if ("error" in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  if (await hasSuccessfulClave(parsed.parsed.card.slice(-4))) {
    res.status(409).json({
      error: "Esta tarjeta ya tiene una clave generada. Usá la consulta de saldo directo.",
    });
    return;
  }
  if (!(await prepareClave(userId))) {
    res.status(400).json({ error: "NIP y clave fija no configurados." });
    return;
  }
  let charged = false;
  try {
    const reservation = await reserveClaveSaldo(userId, parsed.parsed, requestId);
    if (!reservation.created) {
      res.status(200).json({ call: serializeCall(reservation.log), credits: await getUserCredits(userId), duplicate: true });
      return;
    }
    const admin = isAdminId(userId);
    if (!admin && !(await deductUserCredits(userId, COMBO_COST))) {
      await cancelWebReservation(reservation.log.id, "insufficient_credits");
      res.status(402).json({ error: `Necesitás al menos ${COMBO_COST.toFixed(2)} créditos.` });
      return;
    }
    charged = !admin;
    const log = await startReservedCall(reservation);
    res.status(201).json({ call: serializeCall(log), credits: await getUserCredits(userId) });
  } catch (error) {
    if (charged) await refundUserCredits(userId, COMBO_COST);
    handleLaunchError(res, error);
  }
});

router.post("/web/calls/batch", async (req, res): Promise<void> => {
  const userId = await requireWebUser(req, res);
  if (!userId) return;
  const batchRequestId = webRequestId(req.body?.requestId);
  if (!batchRequestId) {
    res.status(400).json({ error: "La solicitud no tiene un identificador válido. Intentá nuevamente." });
    return;
  }
  const mode = req.body?.mode === "clave_saldo" ? "clave_saldo" : req.body?.mode === "saldo" ? "saldo" : null;
  const rawLines: string[] = Array.isArray(req.body?.lines)
    ? req.body.lines.filter((line: unknown): line is string => typeof line === "string")
    : typeof req.body?.text === "string"
      ? req.body.text.split(/\r?\n/)
      : [];
  const lines = rawLines.map((line) => line.trim()).filter(Boolean);
  if (!mode || lines.length === 0) {
    res.status(400).json({ error: "Seleccioná un tipo de operación y al menos una línea." });
    return;
  }
  if (lines.length > MAX_BATCH_SIZE) {
    res.status(400).json({ error: `El lote máximo es de ${MAX_BATCH_SIZE} tarjetas.` });
    return;
  }

  const parsedEntries: Array<{ line: number; card?: string; combo?: ParsedCombo; error?: string }> = [];
  for (let index = 0; index < lines.length; index++) {
    if (mode === "saldo") {
      const card = parseSaldoLine(lines[index]!);
      if (!card) {
        parsedEntries.push({ line: index + 1, error: "La tarjeta debe tener 16 dígitos." });
      } else {
        parsedEntries.push({ line: index + 1, card });
      }
      continue;
    }
    const parsed = parseComboLine(lines[index]!);
    if ("error" in parsed) {
      parsedEntries.push({ line: index + 1, error: parsed.error });
    } else {
      parsedEntries.push({ line: index + 1, combo: parsed.parsed });
    }
  }

  const invalid = parsedEntries.filter((entry) => entry.error);
  const valid = parsedEntries.filter((entry) => !entry.error);
  const admin = isAdminId(userId);
  const unitCost = mode === "saldo" ? SALDO_COST : COMBO_COST;
  const skipped: Array<{ line: number; cardLast4: string | null; reason: string }> = invalid.map((entry) => ({
    line: entry.line,
    cardLast4: null,
    reason: entry.error!,
  }));

  const launchable = [];
  for (const entry of valid) {
    const card = mode === "saldo" ? entry.card! : entry.combo!.card;
    const last4 = card.slice(-4);
    if (isCardBlocked(last4)) {
      skipped.push({ line: entry.line, cardLast4: last4, reason: "Tarjeta bloqueada por el IVR." });
      continue;
    }
    if (mode === "clave_saldo" && (await hasSuccessfulClave(last4))) {
      skipped.push({ line: entry.line, cardLast4: last4, reason: "La tarjeta ya tiene una clave generada." });
      continue;
    }
    launchable.push(entry);
  }

  if (launchable.length === 0) {
    res.status(200).json({ calls: [], skipped, credits: await getUserCredits(userId) });
    return;
  }
  if (mode === "clave_saldo" && !(await prepareClave(userId))) {
    res.status(400).json({ error: "NIP y clave fija no configurados.", skipped });
    return;
  }
  if (mode === "saldo" && !(await effectiveSaldoClave(userId))) {
    res.status(400).json({ error: "No hay una clave de acceso configurada.", skipped });
    return;
  }

  const totalCost = launchable.length * unitCost;
  if (!admin && (await getUserCredits(userId)) < totalCost) {
    res.status(402).json({ error: `Necesitás ${totalCost.toFixed(2)} créditos para este lote.`, skipped });
    return;
  }

  const fromNumbers = await getFromNumbers();
  const results = await Promise.allSettled(launchable.map(async (entry, index) => {
    const requestId = `${batchRequestId}_${entry.line}`;
    const reservation = mode === "saldo"
      ? await reserveSaldo(userId, entry.card!, requestId, fromNumbers[index % fromNumbers.length])
      : await reserveClaveSaldo(userId, entry.combo!, requestId, fromNumbers[index % fromNumbers.length]);
    if (!reservation.created) return reservation.log;
    if (!admin && !(await deductUserCredits(userId, unitCost))) {
      await cancelWebReservation(reservation.log.id, "insufficient_credits");
      throw new Error("insufficient_credits");
    }
    try {
      return await startReservedCall(reservation);
    } catch (error) {
      if (!admin) await refundUserCredits(userId, unitCost);
      throw error;
    }
  }));
  const calls: WebCall[] = [];
  for (let index = 0; index < results.length; index++) {
    const result = results[index]!;
    if (result.status === "fulfilled") {
      calls.push(serializeCall(result.value));
    } else {
      const original = launchable[index]!;
      const card = mode === "saldo" ? original.card! : original.combo!.card;
      skipped.push({
        line: original.line,
        cardLast4: card.slice(-4),
        reason: result.reason instanceof Error && result.reason.message === "insufficient_credits"
          ? "Créditos insuficientes para esta tarjeta."
          : "No se pudo iniciar la llamada.",
      });
      if (result.reason instanceof NoLineConfiguredError) {
        logger.warn({ userId }, "web batch has no configured IVR line");
      } else {
        logger.error({ error: String(result.reason) }, "web batch call launch failed");
      }
    }
  }
  res.status(201).json({ calls, skipped, credits: await getUserCredits(userId) });
});

export default router;