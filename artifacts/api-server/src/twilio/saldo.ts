import twilio from "twilio";
import {
  LISTEN,
  listenThen,
  isGreetingFragment,
} from "./twiml";
import { isTransferPhrase, isServiceUnavailablePhrase } from "./clave";
import { extractAmount } from "../services/balance";

export type SaldoPhase =
  | "menu"
  | "card"
  | "token_r1"
  | "token_r2"
  | "token_end"
  | "code"
  | "confirm1"
  | "balance"
  | "done";

export type SaldoFailReason =
  | "card_rejected"
  | "transfer"
  | "code_rejected"
  | "no_balance"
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
  liveCode?: { waitingSince: string; value?: string };
}

export interface BuildSaldoResult {
  xml: string;
  state: SaldoState;
  finished: boolean;
}

export function initialSaldoState(): SaldoState {
  return { phase: "menu", retries: {}, succeeded: false };
}

/** Pausa de un segundo antes de cada tono. */
const LEAD = "ww";

/** Frase completa con la que el IVR pide la tarjeta. */
const CARD_CUE = /n[uú]mero\s+de\s+cuenta/i;

const MONOLOGO = /mejor\s+realiza\s+la\s+aclaraci[oó]n|todos\s+nuestros\s+ejecutivos|no\s+podemos\s+atenderte\s+en\s+este\s+momento/i;
const CONTINUAR3 = /continuar\s+marca\s+3|marca\s+3/i;
const MONOLOGO_PREFIXES = [
  "418925", "491341", "491366", "493172", "491375", "491376",
  "491575", "491576", "493158", "493173", "544549", "547096", "547078",
];
const tieneMonologo = (card: string): boolean =>
  MONOLOGO_PREFIXES.some((p) => card.startsWith(p));
const MENU_SALDO = /saldo[\s\S]{0,60}marca\s+2|marca\s+2[\s\S]{0,60}saldo/i;

const TOKEN = /token|celular/i;
const CODE = /clave\s+de\s+acceso/i;
const REJECTED = /inv[aá]lid|no\s+(?:fue\s+)?recibid|no\s+se\s+recibi[oó]|no\s+podemos\s+continuar/i;

export function buildSaldoTwiml(params: {
  inputs: { card: string; accessCode: string; seed: string };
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

  const play = (digits: string): void => {
    response.play({ digits: `${LEAD}${digits}` });
  };

  const retry = (key: string, max = 3): boolean => {
    const n = (state.retries[key] ?? 0) + 1;
    state.retries[key] = n;
    return n <= max;
  };

  const sendCode = (): BuildSaldoResult => {
    response.play({ digits: `w${state.liveCode?.value ?? inputs.accessCode}` });
    if (state.liveCode?.value) delete state.liveCode;
    state.phase = "code";
    listen();
    return go();
  };

  if (state.phase !== "menu" && isServiceUnavailablePhrase(speech)) {
    return finish(false, "service_unavailable");
  }

  const enBaile =
    state.phase === "token_r1" || state.phase === "token_r2" || state.phase === "token_end";
  if (!(enBaile && REJECTED.test(s)) && state.phase !== "menu" && isTransferPhrase(speech)) {
    return finish(false, "transfer");
  }

  switch (state.phase) {
    /* Espera la frase completa de la tarjeta antes de teclearla. */
    case "menu": {
      if (CARD_CUE.test(speech)) {
        play(inputs.card);
        state.phase = "card";
        listen();
        return go();
      }
      if (MENU_SALDO.test(s)) {
        response.play({ digits: "2" });
        listen();
        return go();
      }
      if (!speech || MONOLOGO.test(s) || CONTINUAR3.test(s) || tieneMonologo(inputs.card)) {
        response.play({ digits: "3" });
        listen();
        return go();
      }
      const saludos = state.retries["menu"] ?? 0;
      if (isGreetingFragment(speech) && saludos < 3) {
        state.retries["menu"] = saludos + 1;
        listen(2.5);
        return go();
      }
      if (!CARD_CUE.test(speech)) {
        const esperas = state.retries["menu_wait"] ?? 0;
        if (esperas < 8) {
          state.retries["menu_wait"] = esperas + 1;
          listen(2.5);
          return go();
        }
      }
      play(inputs.card);
      state.phase = "card";
      listen();
      return go();
    }

    case "card": {
      if (REJECTED.test(speech)) {
        if (!retry("card", 3)) return finish(false, "card_rejected");
        play(inputs.card);
        listen();
        return go();
      }
      if (TOKEN.test(speech)) {
        play("2");
        state.phase = "token_r1";
        listen();
        return go();
      }
      if (CODE.test(speech)) return sendCode();
      if (CARD_CUE.test(speech)) {
        play(inputs.card);
        listen();
        return go();
      }
      if (MONOLOGO.test(s) || CONTINUAR3.test(s) || tieneMonologo(inputs.card)) {
        response.play({ digits: "3" });
        listen();
        return go();
      }
      return sendCode();
    }

    /* Baile: un 2 para entrar y luego 222 en cada repetición. */
    case "token_r1":
    case "token_r2":
    case "token_end": {
      if (CODE.test(speech) || REJECTED.test(speech)) return sendCode();
      if (!retry("token", 6)) return finish(false, "token_exhausted");
      play("222");
      state.phase = state.phase === "token_r1" ? "token_r2" : "token_end";
      listen();
      return go();
    }

    case "code": {
      if (REJECTED.test(speech)) {
        if (!retry("code", 2)) return finish(false, "code_rejected");
        return sendCode();
      }
      response.play({ digits: "w1" });
      state.phase = "confirm1";
      listen();
      return go();
    }

    case "confirm1": {
      response.play({ digits: "w1" });
      state.phase = "balance";
      listen(8);
      return go();
    }

    case "balance": {
      const re = /\b(?:tu|su)\s+saldo\b/gi;
      const tramos: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(speech))) {
        tramos.push(speech.slice(m.index).split(/para\s+escuchar\s+nuevamente/)[0] ?? "");
      }
      if (tramos.length > 0) {
        const bueno =
          [...tramos].reverse().find((t) => !/retenido/.test(t)) ??
          tramos[tramos.length - 1]!;
        if (extractAmount(bueno)) {
          state.balanceText = bueno.trim();
          return finish(true);
        }
        if (/no\s+se\s+pudo\s+consultar|no\s+fue\s+posible|sin\s+saldo/i.test(speech)) {
          return finish(false, "no_balance");
        }
      }
      if (!retry("balance", 1)) {
        if (speech) state.lastSpeech = speech.slice(0, 300);
        return finish(false, "no_balance");
      }
      {
        const g = response.gather({
          input: ["speech"] as ["speech"],
          speechTimeout: "8",
          timeout: LISTEN.timeout,
          language: LISTEN.language,
          action: actionBaseUrl,
          method: "POST",
        });
        g.play({ digits: "w1" });
        response.redirect({ method: "POST" }, `${actionBaseUrl}&noinput=1`);
      }
      return go();
    }

    default:
      return finish(false, "unknown");
  }
}

export function saldoFailureMessage(state: SaldoState): string {
  switch (state.failReason) {
    case "card_rejected":
      return "🙃 No se logró capturar el número de cuenta, parece que tu tarjeta tiene bloqueo de clave, intenta con otra 🙏";
    case "transfer":
      return "🙃 Lo siento mucho parece que tu tarjeta tiene bloqueo de clave intenta con otra 🙏";
    case "service_unavailable":
      return "😯Parece que el sistema del banco no está disponible en este momento";
    case "code_rejected":
      return "❌ La clave de acceso fue rechazada";
    case "no_balance":
      return "❌ No se detectó el saldo — revisá la grabación";
    case "token_exhausted":
      return "❌ No se pudo completar la autenticación por token";
    default:
      return "❌ No se logró consultar el saldo";
  }
}