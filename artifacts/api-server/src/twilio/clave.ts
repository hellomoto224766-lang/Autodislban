import twilio from "twilio";
import {
  listenThen,
  isGreetingFragment,
} from "./twiml";

/* ───────────────────────────── límites ───────────────────────────── */

export const MAX_QUESTION_CALLBACKS = 40;
const MAX_SILENCES = 3;
const QUESTIONNAIRE_SPEECH_TIMEOUT: "auto" = "auto";
const MAX_TOKEN_DANCE = 2;
const MAX_CAPTURE_RETRIES = 3;
const MAX_COMBOS = 6;

export const FIXED_CLAVE_NIP = "2402";
export const FIXED_CLAVE_PHONE = "9994357898";
export const FIXED_CLAVE_CP = "86250";

const PERSONAL_KEYS = new Set<QuestionKey>([
  "fechaNac",
  "edad",
  "cp",
  "nip",
  "telefono",
]);

const OPTION_CUE = /para\s+(?:s[ií]|no)\b|marca\s+(?:uno|dos)\b/;
const YESNO_TAIL = /para\s+no\b|marca\s+dos|marcados|marcador/i;

/* ───────────────────────────── tipos ───────────────────────────── */

export type ClavePhase =
  | "greeting"
  | "prefix"
  | "questionnaire"
  | "confirm"
  | "verify"
  | "done";

export type QuestionKey =
  | "card"
  | "vencimiento"
  | "cvv"
  | "token"
  | "nip"
  | "fechaNac"
  | "edad"
  | "cp"
  | "telefono"
  | "compra"
  | "otraCompra"
  | "retiros"
  | "cuantasTarjetas"
  | "otrasTarjetas"
  | "tarjetasCredito"
  | "hipotecario"
  | "automotriz"
  | "banca";

export interface ClaveInputs {
  card: string;
  expiry?: string;
  cvv?: string;
  nip?: string;
  birthDate?: string;
  age?: string;
  postalCode?: string;
  phone?: string;
}

export interface ClaveState {
  phase: ClavePhase;
  qcount: number;
  attempts: Partial<Record<QuestionKey, number>>;
  captureRetries?: number;
  comboIndex?: number;
  prefixStep?: number;
  pendingSaldo?: boolean;
  succeeded?: boolean;
  lastKey?: QuestionKey;
  silences?: number;
  tokenDancing?: boolean;
  tokenDancingCount?: number;
  lastSpeech?: string;
  prevSpeech?: string;
  tailKey?: string;
  tailWaits?: number;
  failReason?: string;
  failPhrase?: string;
}

/* ───────────────────────── respuestas por combo ───────────────────────── */

export type ClaveCombination = Partial<Record<QuestionKey, string>>;

/** 1: todo negativo. 2: tarjetas adicionales y titular. 3: compra.
 *  4: retiros. 5: compra + adicionales. 6: compra + titular + retiros.
 *  Banco en línea nunca sale de aquí: depende de si hubo token. */
export const MAX_CLAVE_CALL_ATTEMPTS = 6;
export const CLAVE_COMBINATIONS: readonly ClaveCombination[] = [
  {},
  { otrasTarjetas: "1", cuantasTarjetas: "1" },
  { compra: "1" },
  { retiros: "1" },
  { compra: "1", otrasTarjetas: "1" },
  { compra: "1", cuantasTarjetas: "1", retiros: "1" },
];

function optionValue(state: ClaveState, key: QuestionKey): string {
  const fromCombo = CLAVE_COMBINATIONS[Math.min(state.comboIndex ?? 0, CLAVE_COMBINATIONS.length - 1)]?.[key];
  if (fromCombo) return fromCombo;
  if (key === "cuantasTarjetas" || key === "retiros") return "0";
  return "2";
}

/** Banco en línea: 1 si en esta llamada hubo token, 2 si no. */
export function bancaValue(hadToken: boolean): string {
  return hadToken ? "1" : "2";
}

/* ───────────────────────────── detectores ───────────────────────────── */

export function classifyQuestion(speech?: string): QuestionKey | null {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return null;

  if (/token/.test(s)) return "token";
  if (/hipotecari/.test(s)) return "hipotecario";
  if (/automotriz|autom[oó]vil/.test(s)) return "automotriz";
  if (/otra\s+compra|otro\s+consumo/.test(s)) return "otraCompra";
  if (/cu[aá]nt\w*\s+tarjeta|digite.*n[uú]mero.*tarjeta/.test(s)) return "cuantasTarjetas";
  if (/otra[s]?\s+tarjeta|tarjeta[s]?\s+adicional|maneja\s+otras/.test(s)) return "otrasTarjetas";
  if (/nacimiento/.test(s)) return "fechaNac";
  if (/vencimiento|\bmes\b.*\ba[ñn]o\b|\ba[ñn]o\b.*\bmes\b|\ba[ñn]o\b/.test(s)) return "vencimiento";
  if (/parte\s+posterior|tres\s+[uú]ltimos|c[oó]digo\s+de\s+seguridad|ccv|cvv/.test(s)) return "cvv";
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

export function isTransferPhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return false;
  return (
    /transferi/.test(s) ||
    /comunicar(te|le|nos)/.test(s) ||
    /asesor|ejecutivo|operador|representante|agente/.test(s) ||
    /no\s+podemos\s+continuar\s+sin\s+una\s+respuesta/.test(s) ||
    /ha\s+sobrepasado\s+el\s+l[ií]mite\s+de\s+intentos/.test(s) ||
    /agradece\s+tu\s+preferencia/.test(s)
  );
}

export function isServiceUnavailablePhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return false;
  return (
    /servicio\s+no\s+se\s+encuentra\s+disponible/.test(s) ||
    /servicio\s+no\s+est[aá]\s+disponible/.test(s) ||
    /por\s+el\s+momento\s+el\s+servicio.*no.*disponible/.test(s)
  );
}

export function isSameClavePhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  return /no\s+puede\s+ser\s+igual\s+a\s+la\s+anterior|igual\s+a\s+la\s+anterior/.test(s);
}

export function isSuccessPhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return false;
  return (
    /seis\s*d[ií]gitos/.test(s) ||
    /nueva\s+clave/.test(s) ||
    /consecutiv/.test(s) ||
    /marca\s+tu\s+(n[uú]mero\s+de\s+)?clave/.test(s)
  );
}

export function isUnreceivedPhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  if (!s.trim()) return false;
  return (
    /no\s+fue\s+recibida/.test(s) ||
    /n[uú]mero\s+(es\s+)?inv[aá]lido/.test(s) ||
    /respuesta\s+(es\s+)?inv[aá]lida/.test(s) ||
    /no\s+se\s+recibi[oó]/.test(s)
  );
}

export function isWrongInfoPhrase(speech: string): boolean {
  const s = (speech ?? "").toLowerCase();
  return (
    /informaci[oó]n\s+que\s+(se\s+)?proporcion/.test(s) && /no\s+es\s+correcta/.test(s)
  );
}

/* ───────────────────────────── valores ───────────────────────────── */

/** Prefijo: 5 y luego 2, con un segundo entre ambos. */
export function buildClavePrefix(_inputs?: ClaveInputs): {
  responses: string[];
  ignoreInvalid: Set<number>;
} {
  return { responses: ["5", "2"], ignoreInvalid: new Set<number>() };
}

export function personalValue(key: QuestionKey, inputs: ClaveInputs): string {
  switch (key) {
    case "fechaNac":
      return inputs.birthDate ?? "";
    case "edad":
      return inputs.age ?? "";
    case "cp":
      return inputs.postalCode ?? FIXED_CLAVE_CP;
    case "nip":
      return inputs.nip ?? FIXED_CLAVE_NIP;
    case "telefono":
      return inputs.phone ?? FIXED_CLAVE_PHONE;
    default:
      return "";
  }
}

/** Vencimiento como MMAA, limpio y con el mes a dos dígitos. */
export function normalizeExpiry(raw: string | undefined): string {
  const parts = (raw ?? "").split(/\D+/).filter(Boolean);
  if (parts.length < 2) {
    const d = (raw ?? "").replace(/\D/g, "");
    return d.length === 3 ? `0${d}` : d;
  }
  return `${parts[0]!.padStart(2, "0")}${parts[1]!.slice(-2)}`;
}

export function initialClaveState(): ClaveState {
  return {
    phase: "greeting",
    qcount: 0,
    attempts: {},
    captureRetries: 0,
    comboIndex: 0,
  };
}

/* ───────────────────────────── flujo ───────────────────────────── */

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

export function buildClaveTwiml(params: BuildClaveParams): BuildClaveResult {
  const state = params.state ?? initialClaveState();
  const inputs = params.inputs;
  const speechResult = params.speechResult ?? "";
  const actionUrl = (t: string) => `${params.actionBaseUrl}?t=${encodeURIComponent(t)}`;
  const response = new twilio.twiml.VoiceResponse();

  const done = (justSucceeded = false) => ({
    xml: response.toString(),
    state,
    justSucceeded,
    finished: true,
  });

  const finish = (succeeded: boolean) => {
    state.phase = "done";
    if (!succeeded) state.failPhrase = speechResult.slice(0, 200);
    response.hangup();
    return done(false);
  };

  const keepListening = (speechTimeout?: number | "auto") => {
    const timeout =
      speechTimeout ??
      (state.phase === "questionnaire" ? QUESTIONNAIRE_SPEECH_TIMEOUT : "auto");
    listenThen(response, actionUrl(params.seed), timeout);
    return {
      xml: response.toString(),
      state,
      justSucceeded: false,
      finished: false,
    };
  };

  const play = (digits: string, key: string) => {
    if (!digits) return;
    console.log(JSON.stringify({ msg: "play", key, digits }));
    response.play({ digits });
  };

  /* ── saludo ── */
  if (state.phase === "greeting") {
    if (isGreetingFragment(speechResult)) return keepListening();
    state.phase = "prefix";
    return keepListening();
  }

  /* ── prefijo 5, un segundo, 2 ── */
  if (state.phase === "prefix") {
    const { responses } = buildClavePrefix(inputs);
    if (/inv[aá]lido|no\s+es\s+v[aá]lid/.test(speechResult.toLowerCase())) {
      state.failReason = "card_invalid";
      return finish(false);
    }
    if ((state.prefixStep ?? 0) >= responses.length) {
      state.phase = "questionnaire";
      state.qcount = 0;
      return keepListening();
    }
    response.play({ digits: responses[state.prefixStep ?? 0]! });
    state.prefixStep = (state.prefixStep ?? 0) + 1;
    return keepListening();
  }

  if (state.phase === "done") {
    response.hangup();
    return done(false);
  }

  /* ── texto unido de los dos pedazos ── */
  const fullText = `${state.prevSpeech ?? ""} ${speechResult}`.trim();
  const sr = fullText.toLowerCase();
  state.prevSpeech = speechResult;

  /* ── baile del token ── */
  if (state.tokenDancing) {
    const danceKey = classifyQuestion(fullText);

    if (danceKey === "vencimiento") {
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
      play(normalizeExpiry(inputs.expiry), "vencimiento");
      state.attempts.vencimiento = (state.attempts.vencimiento ?? 0) + 1;
      return keepListening();
    }

    if (danceKey !== null && danceKey !== "token") {
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
    } else if (/no\s+podemos\s+continuar\s+sin\s+una\s+respuesta/.test(sr)) {
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
      state.attempts.token = 2;
      return keepListening();
    } else {
      const danceCount = state.tokenDancingCount ?? 0;
      if (danceCount < MAX_TOKEN_DANCE) {
        response.play({ digits: "2" });
        state.tokenDancingCount = danceCount + 1;
        state.qcount += 1;
        return keepListening();
      }
      state.tokenDancing = false;
      state.tokenDancingCount = 0;
    }
  }

  /* ── el IVR se rinde y sigue explicando: no colgar ── */
  if (
    (state.attempts.token ?? 0) >= 1 &&
    /le\s+recordamos\s+que\s+su\s+clave|es\s+la\s+llave\s+que\s+le\s+permite|servicios\s+automatizados\s+del\s+centro\s+de\s+contacto/.test(sr) &&
    !/su\s+llamada\s+ser[aá]|ser[aá]s\s+atendid|ejecutiv|asesor|operador|transferi/.test(sr)
  ) {
    state.tokenDancing = false;
    state.tokenDancingCount = 0;
    state.attempts.token = 2;
    return keepListening();
  }

  /* ── servicio no disponible ── */
  if (isServiceUnavailablePhrase(speechResult)) {
    state.failReason = "service_unavailable";
    return finish(false);
  }

  /* ── transferencia, solo si el texto no es pregunta ── */
  const earlyKey = classifyQuestion(fullText);
  if (earlyKey === null && isTransferPhrase(speechResult)) {
    const personalAttempted = [...PERSONAL_KEYS].some(
      (k) => (state.attempts[k] ?? 0) > 0,
    );
    state.failReason = personalAttempted ? "clave_block" : "card_blocked";
    return finish(false);
  }

  /* ── confirmación de la clave nueva ── */
  if (state.phase === "confirm") {
    play(params.newClave, "claveNueva");
    state.phase = "verify";
    return keepListening();
  }

  if (state.phase === "verify") {
    if (/creada|exitosamente/.test(sr)) {
      state.phase = "done";
      state.succeeded = true;
      return done(true);
    }
    return keepListening();
  }

  /* ── cuestionario ── */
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

  const answer = (key: QuestionKey, resend: boolean) => {
    state.lastKey = key;
    if (!resend) state.captureRetries = 0;

    switch (key) {
      case "token":
        state.tokenDancing = true;
        state.tokenDancingCount = 0;
        response.play({ digits: "2" });
        state.attempts.token = (state.attempts.token ?? 0) + 1;
        return keepListening();
      case "card":
        play(inputs.card ?? "", "card");
        state.attempts.card = (state.attempts.card ?? 0) + 1;
        return keepListening();
      case "vencimiento":
        play(normalizeExpiry(inputs.expiry), "vencimiento");
        state.attempts.vencimiento = (state.attempts.vencimiento ?? 0) + 1;
        return keepListening();
      case "cvv":
        play(inputs.cvv ?? "", "cvv");
        state.attempts.cvv = (state.attempts.cvv ?? 0) + 1;
        return keepListening();
      case "banca":
        play(bancaValue((state.attempts.token ?? 0) > 0), "banca");
        state.attempts.banca = (state.attempts.banca ?? 0) + 1;
        return keepListening();
      default:
        if (PERSONAL_KEYS.has(key)) {
          play(personalValue(key, inputs), key);
        } else {
          play(optionValue(state, key), key);
        }
        state.attempts[key] = (state.attempts[key] ?? 0) + 1;
        return keepListening();
    }
  };

  /* No recibida o inválida: repetir el mismo valor, hasta 3 veces. */
  if (isUnreceivedPhrase(speechResult) && state.lastKey) {
    state.captureRetries = (state.captureRetries ?? 0) + 1;
    if ((state.captureRetries ?? 0) > MAX_CAPTURE_RETRIES) {
      state.failReason = "ivr_hangup";
      return finish(false);
    }
    return answer(state.lastKey, true);
  }

  /* Información incorrecta: siguiente combo; en la última pregunta, colgar. */
  if (isWrongInfoPhrase(speechResult)) {
    const last = state.lastKey;
    const esUltima =
      last === "automotriz" || last === "hipotecario" || last === "banca";
    if (esUltima || (state.comboIndex ?? 0) >= MAX_COMBOS - 1) {
      state.failReason = "card_blocked";
      return finish(false);
    }
    state.comboIndex = (state.comboIndex ?? 0) + 1;
    return keepListening();
  }

  /* El IVR pide la clave nueva. */
  if (isSuccessPhrase(speechResult)) {
    play(params.newClave, "claveNueva");
    state.phase = "confirm";
    return keepListening();
  }

  /* Regreso al menú de clave: obtener o cambiar. */
  if (
    /obtener|cambiar/.test(sr) &&
    /clave/.test(sr) &&
    /marca\s+(?:uno|1)\b/.test(sr) &&
    !state.lastKey
  ) {
    response.play({ digits: "1" });
    return keepListening();
  }

  const key = earlyKey;
  if (key === null) return keepListening();

  /* Preguntas de sí/no: esperar la segunda opción, una sola vez. */
  const esOpcion =
    key === "otrasTarjetas" ||
    key === "compra" ||
    key === "otraCompra" ||
    key === "hipotecario" ||
    key === "automotriz" ||
    key === "banca" ||
    key === "retiros";

  const tailWaited = state.tailKey === key ? (state.tailWaits ?? 0) : 0;
  if (
    esOpcion &&
    tailWaited < 1 &&
    fullText.length < 90 &&
    OPTION_CUE.test(fullText) &&
    !YESNO_TAIL.test(fullText)
  ) {
    state.tailKey = key;
    state.tailWaits = tailWaited + 1;
    return keepListening();
  }

  return answer(key, false);
}

