import { logger } from "../lib/logger";
import twilio from "twilio";
import { isInvalidSpeech, listenThen } from "./twiml";

/** Datos del comando /clave. Ver comentarios de origen en el bot. */
export interface ClaveInputs {
  card: string;
  expiry: string;
  cvv: string;
  nip: string;
  birthDate: string;
  age: string;
  postalCode: string;
  phone: string;
}

export const FIXED_CLAVE_NIP = "2402";
export const FIXED_CLAVE_PHONE = "9994357898";
export const FIXED_CLAVE_CP = "86250";

export interface ClaveState {
  phase: "greeting" | "prefix" | "questionnaire" | "confirm" | "verify" | "done";
  prefixStep: number;
  attempts: Record<string, number>;
  qcount: number;
  succeeded: boolean;
  tokenDancing: boolean;
  tokenDancingCount?: number;
  failReason?: "service_unavailable" | "card_blocked" | "clave_already_set" | "clave_block" | "card_invalid" | "invalid_prefix_response" | "question_attempts_exhausted" | "questionnaire_limit" | "verification_failed" | "ivr_hangup" | "combos_exhausted" | "twilio_call_failed";
  failPhrase?: string;
  lastSpeech?: string;
  combo?: Partial<Record<string, string>>;
  comboIndex?: number;
  pendingSaldo?: boolean;
  /** Ronda de preguntas dentro de la llamada: 1 o 2. */
  ronda?: number;
  /** Última pregunta contestada, para repetirla si el IVR la rechaza. */
  lastKey?: string;
  /** Combo de la segunda ronda (comboIndex + 1). */
  combo2?: Partial<Record<string, string>>;
}

export interface ClaveCombination {
  cuantasTarjetas: string;
  compra: string;
  retiros: string;
  hipotecario: string;
  otrasTarjetas: string;
}

/**
 * Combinaciones por llamada, dos por llamada (ronda 1 y ronda 2).
 * Orden: cada positiva sola, luego las parejas, luego la terna.
 *   0 base · 1 otra tarjeta · 2 compra · 3 retiros · 4 otra tarjeta+compra
 *   5 otra tarjeta+retiros · 6 compra+retiros · 7 todas
 */
export const CLAVE_COMBINATIONS: readonly ClaveCombination[] = [
  { compra: "2", retiros: "0", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "2" },
  { compra: "2", retiros: "0", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "2" },
  { compra: "1", retiros: "0", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "2" },
  { compra: "2", retiros: "1", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "2" },
  { compra: "1", retiros: "0", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "2" },
  { compra: "2", retiros: "1", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "2" },
  { compra: "1", retiros: "1", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "2" },
  { compra: "1", retiros: "1", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "2" },
];

/** Máximo de llamadas de clave: cuatro llamadas de dos rondas. */
export const MAX_CLAVE_CALL_ATTEMPTS = 9;

export function initialClaveState(): ClaveState {
  return {
    phase: "greeting",
    prefixStep: 0,
    attempts: {},
    qcount: 0,
    succeeded: false,
    tokenDancing: false,
    ronda: 1,
  };
}

export const MAX_QUESTION_CALLBACKS = 40;
const QUESTIONNAIRE_SPEECH_TIMEOUT: "auto" = "auto";
const MAX_TOKEN_DANCE = 2;
/** Repeticiones máximas de una misma pregunta antes de abandonar. */
const MAX_ANSWER_TRIES = 3;

export type QuestionKey =
  | "token" | "card" | "vencimiento" | "cvv" | "fechaNac" | "edad" | "cp"
  | "nip" | "telefono" | "retiros" | "tarjetasCredito" | "cuantasTarjetas"
  | "otrasTarjetas" | "compra" | "otraCompra" | "hipotecario" | "automotriz"
  | "banca";

const PERSONAL_KEYS: ReadonlySet<QuestionKey> = new Set([
  "fechaNac", "edad", "cp", "nip", "telefono",
]);

/** Preguntas que cierran la ronda. */
const ULTIMAS: ReadonlySet<string> = new Set(["hipotecario", "banca"]);

const OPTION_ANSWERS: Record<
  "retiros" | "tarjetasCredito" | "cuantasTarjetas" | "otrasTarjetas"
  | "compra" | "otraCompra" | "hipotecario" | "automotriz",
  readonly [string, string]
> = {
  retiros: ["0", "0"],
  tarjetasCredito: ["2", "2"],
  cuantasTarjetas: ["0", "0"],
  otrasTarjetas: ["2", "2"],
  compra: ["2", "2"],
  otraCompra: ["2", "2"],
  hipotecario: ["2", "2"],
  automotriz: ["2", "2"],
};

export function classifyQuestion(speech: string): QuestionKey | null {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return null;
  if (/token/.test(s)) return "token";
  if (/hipotecari/.test(s)) return "hipotecario";
  if (/automotriz|autom[oó]vil|cr[eé]dito\s+auto/.test(s)) return "automotriz";
  if (/otra\s+compra|otro\s+consumo/.test(s)) return "otraCompra";
  if (
    /cu[aá]nt\w*\s+tarjeta|cantidad\s+de\s+tarjeta|n[uú]mero\s+de\s+tarjetas\s+de\s+cr[eé]dito|digite.*n[uú]mero.*tarjeta/.test(s)
  ) return "cuantasTarjetas";
  if (/otra[s]?\s+tarjeta|tarjeta[s]?\s+adicional|adicional.*tarjeta|manejas\s+tarjeta/.test(s)) return "otrasTarjetas";
  if (/nacimiento/.test(s)) return "fechaNac";
  if (/vencimiento|\bmes\b.*\ba[ñn]o\b|\ba[ñn]o\b.*\bmes\b|\ba[ñn]o\b/.test(s)) return "vencimiento";
  if (/parte\s+posterior|tres\s+[uú]ltimos|c[oó]digo\s+de\s+seguridad|informaci[oó]n\s+de\s+tu\s+tarjeta/.test(s)) return "cvv";
  if (/postal/.test(s)) return "cp";
  if (/tel[eé]f[oó]n/.test(s)) return "telefono";
  if (/\bedad\b/.test(s)) return "edad";
  if (/retiro/.test(s)) return "retiros";
  if (/\bnip\b|\bnid\b|\bnick\b|\bmip\b/.test(s)) return "nip";
  if (/n[uú]mero\s+de\s+cuenta|captura.*(n[uú]mero|pl[aá]stico|tarjeta)/.test(s)) return "card";
  if (/banca|banco\s+en\s+l[ií]nea/.test(s)) return "banca";
  if (/tarjeta[s]?\s+de\s+cr[eé]dito/.test(s)) return "tarjetasCredito";
  if (/compra|consumo/.test(s)) return "compra";
  return null;
}

export function isClaveCreatedPhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  return (
    /clave.*creada/.test(s) ||
    /clave\s+(fue|ha\s+sido|ha\s+quedado)\s+asignada/.test(s) ||
    /clave.*generada/.test(s) ||
    /creada\s+exitosamente/.test(s) ||
    /asignada\s+exitosamente/.test(s) ||
    /ha\s+sido\s+creada/.test(s) ||
    /fue\s+creada/.test(s) ||
    /se\s+ha\s+generado/.test(s) ||
    /nueva\s+clave\s+(fue|ha\s+sido)\s+asignada/.test(s)
  );
}

export function isSameClavePhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  return (
    /no puede ser igual a la que ten[ií]as asignada/.test(s) ||
    /clave.*igual.*asignada anteriorment/.test(s)
  );
}

export function isSuccessPhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  return (
    /6\s*d[ií]gitos/.test(s) ||
    /seis\s*d[ií]gitos/.test(s) ||
    /no debe ser igual a la anterior/.test(s) ||
    /nueva clave/.test(s) ||
    /consecutiv/.test(s) ||
    /marca\s+tu\s+(n[uú]mero\s+de\s+)?clave/.test(s)
  );
}

export function isServiceUnavailablePhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return false;
  return (
    /servicio no se encuentra disponible/.test(s) ||
    /servicio no est[aá] disponible/.test(s) ||
    /por el momento.*no.*disponible/.test(s) ||
    /en este momento.*no.*disponible/.test(s) ||
    /sistema no est[aá] disponible/.test(s) ||
    /no podemos atender/.test(s) ||
    /temporalmente fuera de servicio/.test(s)
  );
}

/** ¿El IVR avisó que la información proporcionada no es correcta? */
export function isWrongInfoPhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  return (
    /informaci[oó]n\s+que\s+(se\s+)?proporcion/.test(s) &&
    /no\s+es\s+correcta/.test(s)
  );
}

export function isTransferPhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return false;
  if (/su\s+llamada\s+ser[aá]/.test(s)) return true;
  if (/transferi/.test(s)) return true;
  if (/ejecutivos?\s+(continu[aá]n\s+)?ocupados/.test(s)) return true;
  if (/no\s+cuelgue\s+su\s+llamada.{0,80}ejecutivos?/.test(s)) return true;
  if (/ser[aá]s\s+atendid\w*.{0,30}ejecutiv/.test(s)) return true;
  if (/no\s+podemos\s+continuar\s+sin\s+una\s+respuesta/.test(s)) return true;
  if (/asesor|ejecutivo|operador|representante|agente/.test(s)) return true;
  return false;
}

function personalValue(key: QuestionKey, inputs: ClaveInputs): string {
  switch (key) {
    case "fechaNac":
      return inputs.birthDate;
    case "edad": {
      if (inputs.birthDate?.length === 8) {
        const dd = Number(inputs.birthDate.slice(0, 2));
        const mm = Number(inputs.birthDate.slice(2, 4));
        const yyyy = Number(inputs.birthDate.slice(4, 8));
        const now = new Date();
        let age = now.getFullYear() - yyyy;
        if (now.getMonth() + 1 < mm || (now.getMonth() + 1 === mm && now.getDate() < dd)) age--;
        return String(Math.max(0, age)).padStart(2, "0");
      }
      return inputs.age || "";
    }
    case "cp":
      return inputs.postalCode || FIXED_CLAVE_CP;
    case "nip":
      return inputs.nip || FIXED_CLAVE_NIP;
    case "telefono":
      return inputs.phone || FIXED_CLAVE_PHONE;
    default:
      return "";
  }
}

function bancaValue(includeToken: boolean, _attempt: number): string {
  return includeToken ? "1" : "2";
}

/** Combo vigente según la ronda: la 1 usa el de la llamada, la 2 el siguiente. */
function comboActual(state: ClaveState): Partial<Record<string, string>> | undefined {
  return (state.ronda ?? 1) >= 2 ? (state.combo2 ?? state.combo) : state.combo;
}

export interface ClavePrefix {
  responses: string[];
  ignoreInvalid: Set<number>;
}

export function buildClavePrefix(_inputs?: ClaveInputs): ClavePrefix {
  return { responses: ["5", "2"], ignoreInvalid: new Set<number>() };
}

export interface BuildClaveParams {
  inputs: ClaveInputs;
  includeToken: boolean;
  newClave: string;
  speechResult: string;
  actionBaseUrl: string;
  seed: string;
  state: ClaveState | null;
}

export interface BuildClaveResult {
  xml: string;
  state: ClaveState;
  justSucceeded: boolean;
  finished: boolean;
}

const LEAD_BY_KEY: Record<string, [string, string]> = {
  card: ["ww", "ww"],
  token: ["ww", "ww"],
  vencimiento: ["ww", "ww"],
  cvv: ["ww", "ww"],
};

function playDigits(
  response: InstanceType<typeof twilio.twiml.VoiceResponse>,
  digits: string,
  key: QuestionKey | "personal" = "personal",
  attempt = 0,
): void {
  const pair = LEAD_BY_KEY[key];
  const lead = pair ? pair[attempt >= 1 ? 1 : 0] : "ww";
  logger.info({ key, digits, lead }, "envia digitos");
  response.play({ digits: `${lead}${digits}` });
}

const OPTION_CUE =
  /marca\s*[12]\b|marca\s+(uno|dos)\b|para\s+no\b|para\s+(as[ií]|s[ií])\b/;

const YESNO_KEYS = new Set<QuestionKey>([
  "tarjetasCredito", "otrasTarjetas", "compra", "otraCompra",
  "hipotecario", "automotriz", "banca",
]);

function playOptionDigits(
  response: InstanceType<typeof twilio.twiml.VoiceResponse>,
  digits: string,
  key: QuestionKey,
  speechResult: string,
): void {
  if (key === "otrasTarjetas") {
    response.play({ digits: `ww${digits}` });
    return;
  }
  const heardOptions = OPTION_CUE.test((speechResult ?? "").toLowerCase());
  const isRetry = /no fue recibida|escuchar nuevamente|no es correcta|intenta de nuevo|inv[aá]lid/i.test(speechResult ?? "");
  const waitTail = YESNO_KEYS.has(key) && !heardOptions && !isRetry;
  const lead = waitTail ? "ww" : "ww";
  response.play({ digits: `${lead}${digits}` });
}

export function buildClaveTwiml(params: BuildClaveParams): BuildClaveResult {
  const { inputs, includeToken, newClave, speechResult, actionBaseUrl, seed } = params;
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();
  const state: ClaveState = params.state
    ? { ...params.state, attempts: { ...params.state.attempts } }
    : initialClaveState();

  const finish = (succeeded: boolean, justSucceeded = false): BuildClaveResult => {
    response.hangup();
    state.phase = "done";
    state.succeeded = succeeded;
    if (!succeeded && !state.failReason) state.failReason = "ivr_hangup";
    if (!succeeded && speechResult) state.lastSpeech = speechResult.slice(0, 200);
    return { xml: response.toString(), state, justSucceeded, finished: true };
  };

  const keepListening = (speechTimeout?: number | "auto"): BuildClaveResult => {
    const timeout =
      speechTimeout ??
      (state.phase === "questionnaire" ? QUESTIONNAIRE_SPEECH_TIMEOUT : "auto");
    listenThen(response, actionBaseUrl, timeout);
    return { xml: response.toString(), state, justSucceeded: false, finished: false };
  };

  if (state.phase === "greeting") {
    state.phase = "prefix";
    state.prefixStep = 0;
    return keepListening();
  }

  // Baile del token.
  if (state.tokenDancing) {
    const danceKey = classifyQuestion(speechResult);
    if (danceKey === "vencimiento") {
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
      response.play({ digits: `ww${inputs.expiry}` });
      state.attempts["vencimiento"] = (state.attempts["vencimiento"] ?? 0) + 1;
      state.lastKey = "vencimiento";
      return keepListening();
    }
    if (danceKey !== null && danceKey !== "token") {
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
    } else {
      if (/no podemos continuar sin una respuesta/i.test(speechResult)) {
        state.tokenDancing = false;
        state.tokenDancingCount = 0;
        state.attempts["token"] = 2;
        return keepListening();
      }
      const danceCount = state.tokenDancingCount ?? 0;
      if (danceCount < MAX_TOKEN_DANCE) {
        response.play({ digits: "ww2" });
        state.tokenDancingCount = danceCount + 1;
        state.qcount += 1;
        return keepListening();
      }
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
    }
  }

  const isMainMenu = state.phase === "prefix" && state.prefixStep === 0;
  const tx = (speechResult ?? "").toLowerCase();
  if (
    (state.attempts.token ?? 0) >= 1 &&
    /le\s+recordamos\s+que\s+su\s+clave|es\s+la\s+llave\s+que\s+le\s+permite|servicios\s+automatizados\s+del\s+centro\s+de\s+contacto/.test(tx) &&
    !/su\s+llamada\s+ser[aá]|ser[aá]s\s+atendid|ejecutiv|asesor|operador|transferi/.test(tx)
  ) {
    state.tokenDancing = false;
    state.tokenDancingCount = 0;
    state.attempts.token = 2;
    return keepListening();
  }

  const earlyKey = classifyQuestion(speechResult);
  if (!isMainMenu && earlyKey === null && isTransferPhrase(speechResult)) {
    if (isServiceUnavailablePhrase(speechResult)) {
      state.failReason = "service_unavailable";
      state.failPhrase = speechResult.slice(0, 200).trim();
    } else {
      const personalAttempted = [...PERSONAL_KEYS].some(
        (k) => (state.attempts[k] ?? 0) > 0,
      );
      state.failReason = state.lastKey
        ? "combos_exhausted"
        : personalAttempted
          ? "clave_block"
          : "card_blocked";
      state.failPhrase = speechResult.slice(0, 200).trim();
    }
    return finish(false);
  }

  if (state.phase === "prefix") {
    const { responses, ignoreInvalid } = buildClavePrefix(inputs);
    const step = state.prefixStep;
    if (!ignoreInvalid.has(step) && isInvalidSpeech(speechResult)) {
      state.failReason = "invalid_prefix_response";
      return finish(false);
    }
    if (step < 0 || step >= responses.length) {
      state.phase = "questionnaire";
      return buildClaveTwiml({ ...params, state });
    }
    playDigits(response, responses[step]!);
    const next = step + 1;
    state.prefixStep = next;
    if (next >= responses.length) state.phase = "questionnaire";
    return keepListening();
  }

  if (state.phase === "confirm") {
    playDigits(response, newClave);
    state.phase = "verify";
    return keepListening();
  }

  if (state.phase === "verify") {
    if (isClaveCreatedPhrase(speechResult)) return finish(true, true);
    if (isSameClavePhrase(speechResult)) state.failReason = "clave_already_set";
    if (!state.failReason) state.failReason = "verification_failed";
    return finish(false);
  }

  if (state.phase === "done") return finish(state.succeeded);

  /* ── cuestionario ── */
  state.qcount += 1;
  if (state.qcount > MAX_QUESTION_CALLBACKS) {
    state.failReason = "questionnaire_limit";
    return finish(false);
  }

  if (isServiceUnavailablePhrase(speechResult)) {
    state.failReason = "service_unavailable";
    state.failPhrase = speechResult.slice(0, 200).trim();
    return finish(false);
  }

  if (
    /deseas\s+que\s+te\s+comunique|para\s+comunicarte\s+con\s+un\s+(ejecutivo|asesor)|(llam[ae]|comuni[cq]\w+)\s+.{0,25}l[ií]nea\s+directa/i.test(speechResult)
  ) {
    state.failReason = "card_blocked";
    return finish(false);
  }

  // La información no es correcta: si es una de las últimas preguntas, se
  // cambia de ronda (el IVR reinicia solo) o se cuelga para que la siguiente
  // llamada suba dos combos. Fuera de las últimas, se repite la misma pregunta.
  if (isWrongInfoPhrase(speechResult)) {
    const last = state.lastKey;
    if (last && ULTIMAS.has(last)) {
      const base = state.comboIndex ?? 0;
      const nextCombo = base + 1;
      if ((state.ronda ?? 1) >= 2 || nextCombo >= CLAVE_COMBINATIONS.length) {
        state.failReason = "combos_exhausted";
        state.failPhrase = speechResult.slice(0, 200).trim();
        return finish(false);
      }
      state.ronda = 2;
      state.attempts = {};
      state.combo2 = CLAVE_COMBINATIONS[nextCombo] as unknown as Partial<Record<string, string>>;
      state.comboIndex = nextCombo;
      return keepListening();
    }
    return keepListening();
  }

  if (isSuccessPhrase(speechResult)) {
    response.play({ digits: `2ww${newClave}` });
    state.phase = "confirm";
    return keepListening();
  }

  const sr = (speechResult ?? "").toLowerCase();
  if (/obtener.*clave|cambiar.*clave/.test(sr) && /marca\s*(1|uno)\b/.test(sr)) {
    if ((state.attempts["card"] ?? 0) >= 2) {
      state.failReason = "question_attempts_exhausted";
      return finish(false);
    }
    response.play({ digits: "wwwwwwww1" });
    return keepListening();
  }

  const key = classifyQuestion(speechResult);
  if (key === null) return keepListening();

  if (key === "token") {
    if (!/capturar|generar|celular|dispositivo/.test(sr)) return keepListening();
    if ((state.attempts["token"] ?? 0) >= 1) return keepListening();
    playDigits(response, "2", "token");
    state.tokenDancing = true;
    state.tokenDancingCount = 0;
    state.attempts["token"] = 1;
    return keepListening();
  }

  if (key === "card" || key === "vencimiento" || key === "cvv") {
    const n = state.attempts[key] ?? 0;
    if (n >= MAX_ANSWER_TRIES) {
      state.failReason = key === "card" ? "card_invalid" : "question_attempts_exhausted";
      return finish(false);
    }
    const digits =
      key === "card" ? inputs.card : key === "vencimiento" ? inputs.expiry : inputs.cvv;
    if (key === "card") {
      response.play({ digits: `${n > 0 ? "ww" : "ww"}${digits}` });
    } else {
      playDigits(response, digits, key, n);
    }
    state.attempts[key] = n + 1;
    state.lastKey = key;
    return keepListening();
  }

  if (PERSONAL_KEYS.has(key)) {
    const attempted = state.attempts[key] ?? 0;
    if (attempted >= MAX_ANSWER_TRIES) {
      state.failReason = "question_attempts_exhausted";
      return finish(false);
    }
    playDigits(response, personalValue(key, inputs), key, attempted);
    state.attempts[key] = attempted + 1;
    state.lastKey = key;
    return keepListening();
  }

  const attempt = state.attempts[key] ?? 0;
  const tailCue =
    key === "fechaNac" ? /\ba[nñ]o\b/i
    : key === "cp" ? /postal/i
    : key === "telefono" ? /tel[eé]fono/i
    : key === "nip" ? /\bnip\b/i
    : undefined;
  if (tailCue && attempt === 0 && speechResult.length < 70 && !tailCue.test(sr)) {
    return keepListening();
  }

  if (
    key === "otrasTarjetas" && attempt > 0 && speechResult.length < 50 &&
    /marca\s+(uno|dos|\d)\b/i.test(speechResult) &&
    !/\bsi\s+(no\s+)?tienes\b/i.test(speechResult)
  ) {
    return keepListening();
  }

  if (key === "banca" && attempt > 0 && !OPTION_CUE.test(sr)) {
    return keepListening();
  }

  if (attempt >= MAX_ANSWER_TRIES) {
    state.failReason = "question_attempts_exhausted";
    return finish(false);
  }

  const combo = comboActual(state);
  const hasCompra = /compra|consumo/.test(sr);
  const hasAuto = /automotriz/.test(sr);
  if (hasCompra && hasAuto) {
    const compraVal = combo?.["compra"] ?? OPTION_ANSWERS.compra[0];
    const autoVal = combo?.["automotriz"] ?? OPTION_ANSWERS.automotriz[0];
    response.play({ digits: `ww${compraVal}ww${autoVal}` });
    state.attempts["compra"] = (state.attempts["compra"] ?? 0) + 1;
    state.attempts["automotriz"] = (state.attempts["automotriz"] ?? 0) + 1;
    state.lastKey = "automotriz";
    return keepListening();
  }

  const pair = OPTION_ANSWERS[key as keyof typeof OPTION_ANSWERS];
  const value =
    key === "banca"
      ? bancaValue(includeToken, attempt)
      : (combo?.[key] ?? (pair?.[0] ?? "2"));
  playOptionDigits(response, value, key, speechResult);
  state.attempts[key] = attempt + 1;
  state.lastKey = key;
  return keepListening();
}