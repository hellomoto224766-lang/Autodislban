import twilio from "twilio";
import { listenThen } from "./twiml";
import { isServiceUnavailablePhrase } from "./clave";
import { extractAmount } from "../services/balance";

export type SaldoPhase =
  | "menu"
  | "card"
  | "afterCard"
  | "monologue"
  | "dance"
  | "awaitCue"
  | "balance"
  | "confirm"
  | "done";

export type SaldoFailReason =
  | "card_rejected"
  | "transfer"
  | "code_rejected"
  | "no_balance"
  | "needs_clave"
  | "token_exhausted"
  | "service_unavailable"
  | "unknown";

export interface SaldoState {
  phase: SaldoPhase;
  retries: Partial<Record<string, number>>;
  succeeded: boolean;
  balanceText?: string;
  lastSpeech?: string;
  failReason?: SaldoFailReason;
  danceCount?: number;
  balanceWaits?: number;
  withToken?: boolean;
  captureFrom?: number;
}

export interface BuildSaldoResult {
  xml: string;
  state: SaldoState;
  finished: boolean;
}

export function initialSaldoState(): SaldoState {
  return { phase: "menu", retries: {}, succeeded: false };
}

/* ── guion por tiempos ──
   Una coma del guion equivale a un segundo: "ww". */

const SEG = "ww";

const seg = (n: number): string => SEG.repeat(n);

/** Tarjetas cuyo IVR suelta el monólogo antes de pedir el 3. */
const MONOLOGO_PREFIXES = [
  "418925", "491341", "491366", "493172", "491375", "491376",
  "491575", "491576", "493158", "493173", "544549", "547096", "547078",
];

/** Segundos mínimos antes de aceptar la palabra "saldo". */
const ESPERA_MONOLOGO = 44;
const ESPERA_NORMAL = 20;

const tieneMonologo = (card: string): boolean =>
  MONOLOGO_PREFIXES.some((p) => card.startsWith(p));

/** Parte la tarjeta en bloques de 4 con un segundo entre cada uno. */
const partirTarjeta = (card: string): string =>
  card.replace(/(.{4})(?=.)/g, `$1${SEG}`);

export function buildSaldoScript(inputs: {
  card: string;
  accessCode: string;
  withToken?: boolean;
}): string {
  const { card, accessCode } = inputs;
  const withToken = inputs.withToken !== false;

  if (tieneMonologo(card)) {
    const partes = [seg(2), "2", seg(5), card, seg(20), "3"];
    if (withToken) {
      partes.push(seg(4), "2", seg(2), "222", seg(3), "222", seg(4));
      partes.push(accessCode, seg(2), "1", seg(2), "1");
    } else {
      partes.push(seg(3), accessCode, seg(2), "1", seg(2), "1");
    }
    return partes.join("");
  }

  const partes = ["2", seg(4), partirTarjeta(card)];
  if (withToken) {
    partes.push(seg(4), "2", seg(3), "222", seg(3), "222", seg(4));
    partes.push(accessCode, seg(2), "1", SEG, "1");
  } else {
    partes.push(seg(2), accessCode, seg(2), "1", SEG, "1");
  }
  return partes.join("");
}

/* ── detectores ── */

const TOKEN = /token|celular/i;
const CODE = /clave\s+de\s+acceso/i;
const CARD_CUE = /n[uú]mero\s+de\s+cuenta[\s\S]{0,90}?(pl[aá]stico|cr[eé]dito)/i;
const REJECTED = /inv[aá]lid|no\s+(?:fue\s+)?recibid|no\s+se\s+recibi[oó]|no\s+podemos\s+continuar/i;
const EXPIRY = /vencimiento|dos\s+d[ií]gitos\s+para\s+el\s+mes/i;
const CVV = /parte\s+posterior|tres\s+[uú]ltimos|c[oó]digo\s+de\s+seguridad/i;
const SALDO = /tu\s+saldo\s+(disponible|retenido)|su\s+saldo\s+(disponible|retenido)|saldo\s+(disponible|retenido)/i;
const END_SALDO = /para\s+escuchar\s+nuevamente/i;

const TRANSFER = /su\s+llamada\s+ser[aá]|ser[aá]s\s+atendid|transferi|no\s+podemos\s+continuar[\s\S]{0,140}(ejecutiv|transfer)/i;

export function buildSaldoTwiml(params: {
  inputs: { card: string; accessCode: string; seed: string; withToken?: boolean };
  speech: string;
  state: SaldoState | null;
  actionBaseUrl: string;
}): BuildSaldoResult {
  const { inputs, speech, actionBaseUrl } = params;
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();

  const state: SaldoState = params.state
    ? { ...params.state, retries: { ...params.state.retries } }
    : initialSaldoState();

  if (state.phase === "done") {
    response.hangup();
    return { xml: response.toString(), state, finished: true };
  }

  const s = (speech ?? "").toLowerCase();

  const listen = (timeout?: number | "auto"): void =>
    listenThen(response, actionBaseUrl, timeout);

  const go = (): BuildSaldoResult => ({ xml: response.toString(), state, finished: false });

  const finish = (ok: boolean, reason?: SaldoFailReason): BuildSaldoResult => {
    response.hangup();
    state.phase = "done";
    state.succeeded = ok;
    if (!ok) state.failReason = reason ?? "unknown";
    if (!ok && speech) state.lastSpeech = speech.slice(0, 300);
    return { xml: response.toString(), state, finished: true };
  };

  const retry = (key: string, max: number): boolean => {
    const n = (state.retries[key] ?? 0) + 1;
    state.retries[key] = n;
    return n <= max;
  };

  /* Toma la última mención del saldo, descarta "retenido" y respeta la espera. */
  const capture = (): boolean => {
    if (Date.now() < (state.captureFrom ?? 0)) return false;
    const re = /\b(?:tu|su)\s+saldo\b/gi;
    const tramos: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const tramo = s.slice(m.index).split(/para\s+escuchar\s+nuevamente/)[0] ?? "";
      tramos.push(tramo);
    }
    if (tramos.length === 0) return false;
    const bueno =
      [...tramos].reverse().find((t) => !/retenido/.test(t)) ??
      tramos[tramos.length - 1];
    state.balanceText = `${state.balanceText ?? ""} ${bueno}`.trim();
    return extractAmount(state.balanceText) !== null;
  };

  /* ── servicio caído: cortar siempre ── */
  if (state.phase !== "menu" && isServiceUnavailablePhrase(speech)) {
    return finish(false, "service_unavailable");
  }

  /* ── transferencia: solo fuera de la grabación del saldo ── */
  if (state.phase !== "menu" && state.phase !== "balance" && TRANSFER.test(speech)) {
    return finish(false, "transfer");
  }

  switch (state.phase) {
    /* El guion completo se manda de una sola vez y se ignora el IVR. */
    case "menu": {
      state.withToken = inputs.withToken !== false;
      const guion = buildSaldoScript({
        card: inputs.card,
        accessCode: inputs.accessCode,
        withToken: state.withToken,
      });
      response.play({ digits: guion });
      state.phase = "balance";
      state.balanceWaits = 0;
      const espera = tieneMonologo(inputs.card) ? ESPERA_MONOLOGO : ESPERA_NORMAL;
      state.captureFrom = Date.now() + espera * 1000;
      listen(15);
      return go();
    }

    case "balance": {
      if (Date.now() < (state.captureFrom ?? 0)) {
        listen(15);
        return go();
      }
      if (/no\s+se\s+pudo\s+consultar|no\s+est[aá]\s+disponible|no\s+fue\s+posible/i.test(s)) {
        return finish(false, "no_balance");
      }
      if (capture()) {
        if (END_SALDO.test(s)) return finish(true);
        state.balanceWaits = (state.balanceWaits ?? 0) + 1;
        if (state.balanceWaits >= 2) return finish(true);
        listen(10);
        return go();
      }
      if (SALDO.test(s) || /pesos|centavos/i.test(s)) {
        state.balanceWaits = (state.balanceWaits ?? 0) + 1;
        if (state.balanceWaits >= 3) return finish(false, "no_balance");
        listen(10);
        return go();
      }
      if (!retry("balance", 2)) return finish(false, "no_balance");
      listen(10);
      return go();
    }

    /* Fases conservadas como respaldo si el guion no alcanza. */
    case "card": {
      if (CARD_CUE.test(s)) {
        response.play({ digits: `${SEG}${inputs.card}` });
        state.phase = "afterCard";
        listen();
        return go();
      }
      if (!retry("card_wait", 5)) return finish(false, "card_rejected");
      listen(15);
      return go();
    }

    case "afterCard": {
      if (REJECTED.test(s) && !CARD_CUE.test(s)) {
        if (!retry("card", 3)) return finish(false, "card_rejected");
        response.play({ digits: `${SEG}${inputs.card}` });
        listen();
        return go();
      }
      if (CARD_CUE.test(s)) {
        response.play({ digits: `${SEG}${inputs.card}` });
        listen();
        return go();
      }
      if (TOKEN.test(s)) {
        response.play({ digits: `${SEG}2` });
        listen();
        return go();
      }
      if (CODE.test(s)) {
        response.play({ digits: `${SEG}${inputs.accessCode}` });
        listen();
        return go();
      }
      if (EXPIRY.test(s) || CVV.test(s)) return finish(false, "needs_clave");
      if (!retry("after_card_wait", 8)) return finish(false, "no_balance");
      listen(15);
      return go();
    }

    case "monologue":
    case "dance":
    case "awaitCue": {
      if (EXPIRY.test(s) || CVV.test(s)) return finish(false, "needs_clave");
      if (!retry(state.phase, 8)) return finish(false, "no_balance");
      listen(15);
      return go();
    }

    default:
      return finish(false, "unknown");
  }
}

export function saldoFailureMessage(state: SaldoState): string {
  switch (state.failReason) {
    case "card_rejected":
      return "🙃 No se logró capturar el número de cuenta, intenta con otra 🙏";
    case "transfer":
      return "🙃 Lo siento mucho parece que tu tarjeta tiene bloqueo de clave intenta con otra 🙏";
    case "service_unavailable":
      return "😕 Parece que el sistema del banco no está disponible en este momento";
    case "code_rejected":
      return "❌ La clave de acceso fue rechazada";
    case "needs_clave":
      return "⚠️ Esta tarjeta todavía no tiene clave generada.\nMandala con /saldo y su RFC para generarla.";
    case "no_balance":
      return "❌ No se detectó el saldo — revisá la grabación";
    case "token_exhausted":
      return "❌ No se pudo completar la autenticación por token";
    default:
      return "❌ No se logró consultar el saldo";
  }
}