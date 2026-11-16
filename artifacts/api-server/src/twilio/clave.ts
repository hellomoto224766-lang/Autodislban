import twilio from "twilio";
import { isInvalidSpeech, listenThen } from "./twiml";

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

export interface ClaveState {
  phase: "greeting" | "prefix" | "questionnaire" | "confirm" | "verify" | "done";
  prefixStep: number;
  attempts: Record<string, number>;
  qcount: number;
  silences?: number;
  succeeded: boolean;
  tokenDancing: boolean;
  tokenDancingCount?: number;
  failReason?: "service_unavailable" | "card_blocked" | "clave_already_set" | "clave_block" | "card_invalid" | "invalid_prefix_response" | "question_attempts_exhausted" | "questionnaire_limit" | "verification_failed" | "ivr_hangup" | "combos_exhausted" | "twilio_call_failed";
  failPhrase?: string;
  lastSpeech?: string;
  combo?: Partial<Record<string, string>>;
  comboIndex?: number;
  pendingSaldo?: boolean;
}

export interface ClaveCombination {
  cuantasTarjetas: string;
  compra: string;
  retiros: string;
  hipotecario: string;
  otrasTarjetas: string;
}

/**
 * Combinaciones de reintento, de menor a mayor complejidad del perfil.
 *
 *   compra: "1" = sí compró, "2" = no compró
 *   retiros: "1" = sí retiró, "0" = no retiró
 *   cuantasTarjetas: "1" = tiene adicional, "0" = sin adicionales
 *   otrasTarjetas: "1" = sí hay otras, "2" = no hay
 *   hipotecario: "1" = sí tiene, "2" = no tiene
 */
export const CLAVE_COMBINATIONS: readonly ClaveCombination[] = [
  { compra: "2", retiros: "0", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "2" },
  { compra: "2", retiros: "0", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "2" },
  { compra: "1", retiros: "0", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "2" },
  { compra: "1", retiros: "0", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "2" },
  { compra: "2", retiros: "1", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "2" },
  { compra: "2", retiros: "1", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "2" },
  { compra: "1", retiros: "1", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "2" },
  { compra: "1", retiros: "1", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "2" },
  { compra: "2", retiros: "0", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "1" },
  { compra: "2", retiros: "0", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "1" },
  { compra: "1", retiros: "0", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "1" },
  { compra: "1", retiros: "0", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "1" },
  { compra: "2", retiros: "1", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "1" },
  { compra: "2", retiros: "1", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "1" },
  { compra: "1", retiros: "1", cuantasTarjetas: "0", otrasTarjetas: "2", hipotecario: "1" },
  { compra: "1", retiros: "1", cuantasTarjetas: "1", otrasTarjetas: "1", hipotecario: "1" },
];

export const MAX_CLAVE_CALL_ATTEMPTS = 6;

export function initialClaveState(): ClaveState {
  return {
    phase: "greeting",
    prefixStep: 0,
    attempts: {},
    qcount: 0,
    succeeded: false,
    tokenDancing: false,
  };
}

/** Tope de callbacks sin progreso. Se reinicia en cada avance. */
export const MAX_QUESTION_CALLBACKS = 40;

const MAX_SILENCES = 3;
const MAX_ANSWER_ATTEMPTS = 2;
const MAX_TOKEN_DANCE = 20;
const QUESTIONNAIRE_SPEECH_TIMEOUT: "auto" = "auto";

export type QuestionKey =
  | "token" | "card" | "vencimiento" | "cvv" | "fechaNac" | "edad" | "cp"
  | "nip" | "telefono" | "retiros" | "tarjetasCredito" | "cuantasTarjetas"
  | "otrasTarjetas" | "compra" | "otraCompra" | "hipotecario" | "automotriz" | "banca";

const PERSONAL_KEYS: ReadonlySet<QuestionKey> = new Set([
  "fechaNac", "edad", "cp", "nip", "telefono",
]);

const OPTION_ANSWERS: Record<
  "retiros" | "tarjetasCredito" | "cuantasTarjetas" | "otrasTarjetas" |
  "compra" | "otraCompra" | "hipotecario" | "automotriz",
  string
> = {
  retiros:         "0",
  tarjetasCredito: "2",
  cuantasTarjetas: "0",
  otrasTarjetas:   "2",
  compra:          "2",
  otraCompra:      "2",
  hipotecario:     "2",
  automotriz:      "2",
};

/** El reto de token solo cuenta con contexto de captura. */
const isTokenChallenge = (s: string): boolean =>
  /token\s+celular|celular.*token|c[oó]digo.*token|token.*(marca|digita|ingresa|genera|captura)/.test(s);

/**
 * Rechazo del IVR. "La información no es correcta" es la frase real del banco
 * y no contiene "inválid", así que no alcanza con `isInvalidSpeech`.
 */
const isRejected = (s: string): boolean =>
  isInvalidSpeech(s) || /no es correcta|no coincide/i.test(s);

export function classifyQuestion(speech: string): QuestionKey | null {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return null;
  if (/token/.test(s)) return "token";
  if (/hipotecari/.test(s)) return "hipotecario";
  if (/automotriz|autom[oó]vil|cr[eé]dito\s+auto/.test(s)) return "automotriz";
  if (/otra\s+compra|otro\s+consumo/.test(s)) return "otraCompra";
  if (
    /cu[aá]nt\w*\s+tarjeta|cantidad\s+de\s+tarjeta|n[uú]mero\s+de\s+tarjetas\s+de\s+cr[eé]dito|digite.*n[uú]mero.*tarjeta/.test(s)
  )
    return "cuantasTarjetas";
  if (/otra[s]?\s+tarjeta|tarjeta[s]?\s+adicional|adicional.*tarjeta|manejas\s+tarjeta/.test(s)) return "otrasTarjetas";
  if (/nacimiento/.test(s)) return "fechaNac";
  if (/vencimiento|\bmes\b.*\ba[ñn]o\b|\ba[ñn]o\b.*\bmes\b|\ba[ñn]o\b/.test(s)) return "vencimiento";
  if (/parte\s+posterior|tres\s+[uú]ltimos|c[oó]digo\s+de\s+seguridad|informaci[oó]n\s+de\s+tu\s+tarjeta/.test(s))
    return "cvv";
  if (/postal/.test(s)) return "cp";
  if (/tel[eé]f[oó]n/.test(s)) return "telefono";
  if (/\bedad\b/.test(s)) return "edad";
  if (/retiro/.test(s)) return "retiros";
  if (/\bnip\b|\bnid\b|\bnick\b|\bmip\b/.test(s)) return "nip";
  if (/n[uú]mero\s+de\s+cuenta|captura.*(n[uú]mero|pl[aá]stico|tarjeta)/.test(s))
    return "card";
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
      return inputs.age;
    }
    case "cp":
      return inputs.postalCode;
    case "nip":
      return inputs.nip;
    case "telefono":
      return inputs.phone;
    default:
      return "";
  }
}

function bancaValue(includeToken: boolean): string {
  return includeToken ? "1" : "2";
}

export interface ClavePrefix {
  responses: string[];
}

/** Navegación fija: 5 (obtener/cambiar clave) → 2. Después, flujo reactivo. */
export function buildClavePrefix(): ClavePrefix {
  return { responses: ["5", "2"] };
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

/**
 * Marca dígitos con pausa previa según el tipo de captura. Sin esa pausa el IVR
 * pierde el primer tono: "tu respuesta no fue recibida" en el vencimiento y
 * "la información no es correcta" en el CVV (479 → 79).
 */
function playDigits(
  response: InstanceType<typeof twilio.twiml.VoiceResponse>,
  digits: string,
  key: QuestionKey | "personal",
  attempt = 0,
): void {
  const lead =
    key === "vencimiento" ? (attempt >= 1 ? "www" : "ww")
    : key === "cvv" ? "ww"
    : "w";
  response.play({ digits: `${lead}${digits}` });
}

const OPTION_CUE = /marca\s*[12]\b|marca\s+(uno|dos)\b|para\s+no\b|para\s+(as[ií]|s[ií])\b/;

const YESNO_KEYS = new Set<QuestionKey>([
  "tarjetasCredito", "otrasTarjetas", "compra",
  "otraCompra", "hipotecario", "automotriz", "banca",
]);

function playOptionDigits(
  response: InstanceType<typeof twilio.twiml.VoiceResponse>,
  digits: string,
  key: QuestionKey,
  speechResult: string,
): void {
  if (key === "otrasTarjetas") {
    response.play({ digits: `wwww${digits}` });
    return;
  }
  const heardOptions = OPTION_CUE.test((speechResult ?? "").toLowerCase());
  const lead = YESNO_KEYS.has(key) && !heardOptions ? "wwwwwww" : "ww";
  response.play({ digits: `${lead}${digits}` });
}

export function buildClaveTwiml(params: BuildClaveParams): BuildClaveResult {
  const { inputs, includeToken, newClave, speechResult, actionBaseUrl } = params;
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();
  // Los defaults van primero: el estado persistido puede venir parcial (por
  // ejemplo solo con `reportSnapshot`, cuando la llamada se crea sin
  // `initialQuestionState`) y sin `phase` el switch cae en `default` y la
  // llamada nunca avanza.
  const state: ClaveState = {
    ...initialClaveState(),
    ...params.state,
    attempts: { ...params.state?.attempts },
  };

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

  if (state.phase === "done") return finish(state.succeeded);

  // ── Baile del token ──────────────────────────────────────────────────────
  // ANTES de los detectores: el IVR rechaza los tokens con "no podemos
  // continuar sin una respuesta válida", que `isTransferPhrase` también matchea.
  const tokenDance = (): BuildClaveResult | null => {
    if (classifyQuestion(speechResult) === "vencimiento") {
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
      state.attempts["vencimiento"] = (state.attempts["vencimiento"] ?? 0) + 1;
      playDigits(response, inputs.expiry, "vencimiento", state.attempts["vencimiento"] - 1);
      return keepListening();
    }
    const danceCount = state.tokenDancingCount ?? 0;
    const rejected = isRejected(speechResult);
    if (rejected && danceCount < MAX_TOKEN_DANCE) {
      response.play({ digits: "ww2" });
      state.tokenDancingCount = danceCount + 1;
      return keepListening();
    }
    if (danceCount < 2) {
      response.play({ digits: "ww2" });
      state.tokenDancingCount = danceCount + 1;
      return keepListening();
    }
    state.tokenDancingCount = danceCount + 1;
    if (state.tokenDancingCount > 8) {
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
      return null;
    }
    return keepListening();
  };

  if (state.tokenDancing) {
    const dance = tokenDance();
    if (dance) return dance;
  }

  // ── Detectores globales ──────────────────────────────────────────────────
  if (isServiceUnavailablePhrase(speechResult)) {
    state.failReason = "service_unavailable";
    state.failPhrase = speechResult.slice(0, 200);
    return finish(false);
  }

  // En el menú el IVR nombra ejecutivos ("para hablar con un ejecutivo marque
  // 9") sin transferir: no es señal de transferencia.
  const inMenu = state.phase === "greeting" || state.phase === "prefix";
  if (!inMenu && isTransferPhrase(speechResult)) {
    const personalAttempted = [...PERSONAL_KEYS].some((k) => (state.attempts[k] ?? 0) > 0);
    state.failReason = personalAttempted ? "clave_block" : "card_blocked";
    state.failPhrase = speechResult.slice(0, 200);
    return finish(false);
  }

  if (isSameClavePhrase(speechResult)) {
    state.failReason = "clave_already_set";
    state.failPhrase = speechResult.slice(0, 200);
    return finish(false);
  }

  switch (state.phase) {
    // El saludo solo escucha y pasa al prefijo: el primer tono sale en el
    // callback siguiente, cuando el colector del menú ya está armado.
    case "greeting": {
      state.phase = "prefix";
      return keepListening();
    }

    case "prefix": {
      const responses = buildClavePrefix().responses;
      const digit = responses[state.prefixStep];
      if (digit === undefined) {
        state.phase = "questionnaire";
        return keepListening();
      }
      if (speechResult && isInvalidSpeech(speechResult)) {
        state.failReason = "invalid_prefix_response";
        return finish(false);
      }
      state.prefixStep += 1;
      // Al enviar el último tono del prefijo se pasa al cuestionario en el mismo
      // callback: el IVR ya está en el menú de clave y espera el "2".
      if (state.prefixStep >= responses.length) state.phase = "questionnaire";
      playDigits(response, digit, "personal");
      return keepListening();
    }

    case "questionnaire": {
      state.qcount += 1;
      if (state.qcount > MAX_QUESTION_CALLBACKS) {
        state.failReason = "questionnaire_limit";
        return finish(false);
      }

      if (!speechResult.trim()) {
        state.silences = (state.silences ?? 0) + 1;
        if (state.silences >= MAX_SILENCES) {
          state.failReason = "ivr_hangup";
          return finish(false);
        }
        return keepListening();
      }
      state.silences = 0;

      // Paso de definir la clave nueva: "2" (activa captura), 2 s y la clave.
      if (isSuccessPhrase(speechResult)) {
        response.play({ digits: `2wwww${newClave}` });
        state.phase = "confirm";
        return keepListening();
      }

      const key = classifyQuestion(speechResult);
      if (!key) return keepListening();

      if (key === "token" && !isTokenChallenge(speechResult.toLowerCase())) {
        return keepListening();
      }

      state.qcount = 0;

      if (key === "token") {
        state.attempts["token"] = (state.attempts["token"] ?? 0) + 1;
        response.play({ digits: "ww2" });
        state.tokenDancing = true;
        state.tokenDancingCount = 0;
        return keepListening();
      }

      if (key === "banca") {
        if ((state.attempts["banca"] ?? 0) > 0) return keepListening();
        state.attempts["banca"] = 1;
        playOptionDigits(response, bancaValue(includeToken), key, speechResult);
        return keepListening();
      }

      if (key === "card") {
        const n = (state.attempts["card"] ?? 0) + 1;
        state.attempts["card"] = n;
        if (n > MAX_ANSWER_ATTEMPTS) {
          state.failReason = "card_invalid";
          return finish(false);
        }
        response.play({ digits: `wwwwww${inputs.card}` });
        return keepListening();
      }

      if (key === "vencimiento" || key === "cvv") {
        const n = (state.attempts[key] ?? 0) + 1;
        state.attempts[key] = n;
        if (n > MAX_ANSWER_ATTEMPTS) {
          state.failReason = "question_attempts_exhausted";
          return finish(false);
        }
        playDigits(
          response,
          key === "vencimiento" ? inputs.expiry : inputs.cvv,
          key,
          n - 1,
        );
        return keepListening();
      }

      if (PERSONAL_KEYS.has(key)) {
        const n = (state.attempts[key] ?? 0) + 1;
        state.attempts[key] = n;
        if (n > MAX_ANSWER_ATTEMPTS) {
          state.failReason = "question_attempts_exhausted";
          return finish(false);
        }
        const value = personalValue(key, inputs);
        if (!value) return keepListening();
        playDigits(response, value, key, n - 1);
        return keepListening();
      }

      if (key in OPTION_ANSWERS) {
        const n = (state.attempts[key] ?? 0) + 1;
        state.attempts[key] = n;
        if (n > MAX_ANSWER_ATTEMPTS) {
          state.failReason = "question_attempts_exhausted";
          return finish(false);
        }
        const value = state.combo?.[key] ?? OPTION_ANSWERS[key as keyof typeof OPTION_ANSWERS];
        playOptionDigits(response, value, key, speechResult);
        return keepListening();
      }

      return keepListening();
    }

    case "confirm": {
      if (isClaveCreatedPhrase(speechResult)) return finish(true, true);
      if (isRejected(speechResult)) {
        state.failReason = "verification_failed";
        return finish(false);
      }
      state.phase = "verify";
      playDigits(response, newClave, "personal");
      return keepListening();
    }

    case "verify": {
      if (isClaveCreatedPhrase(speechResult)) return finish(true, true);
      if (isRejected(speechResult)) {
        state.failReason = "verification_failed";
        return finish(false);
      }
      return keepListening();
    }

    default:
      return keepListening();
  }
}