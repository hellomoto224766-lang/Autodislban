/**
 * Máquina de estados para la consulta de saldo (/saldo, /ss, /mass).
 *
 *   menu → card → [monologue → after3] → [token_r1 → token_r2 → token_end]
 *        → code → confirm1 → balance → done
 *
 * Si la tarjeta no tiene clave, el IVR abre el cuestionario: se marca
 * `pendingQuestionnaire` y la ruta cambia de motor a `buildClaveTwiml`.
 */

import twilio from "twilio";
import {
  LISTEN,
  listenThen,
  seededDigits,
  isGreetingFragment,
  RANDOM_TOKEN_LENGTH,
} from "./twiml";
import {
  classifyQuestion,
  isTransferPhrase,
  isServiceUnavailablePhrase,
} from "./clave";
import { extractAmount } from "../services/balance";

export type SaldoPhase =
  | "menu"
  | "card"
  | "monologue"   // Monólogo de saldos; no responder hasta "para continuar"
  | "after3"      // "3" enviado; esperando token o clave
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
  | "needs_clave"         // La tarjeta no tiene clave: seguir por el cuestionario
  | "unknown";

export interface SaldoState {
  phase: SaldoPhase;
  retries: Partial<Record<string, number>>;
  succeeded: boolean;
  balanceText?: string;
  lastSpeech?: string;
  failReason?: SaldoFailReason;
  /** La tarjeta no tiene clave y el IVR se fue al cuestionario. */
  pendingQuestionnaire?: boolean;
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

// ── Detectores ───────────────────────────────────────────────────────────────

function isAccountPrompt(s: string): boolean {
  return /cuenta|pl[aá]stic|client|cr[eé]dit/i.test(s);
}

function isTokenPrompt(s: string): boolean {
  return /token|celular/i.test(s);
}

function isCodePrompt(s: string): boolean {
  return /clave\s+de\s+acceso/i.test(s);
}

function isRejected(s: string): boolean {
  return /inv[aá]lid|no\s+(?:fue\s+)?recibid|no\s+se\s+recibió|no\s+podemos\s+continuar/i.test(s);
}

function isNoClavePhrase(s: string): boolean {
  return /no\s+tiene\s+clave|sin\s+clave\s+(?:telef[oó]nica|de\s+acceso)|generar\s+tu\s+clave|asignar\s+tu\s+clave|crear\s+tu\s+clave/i.test(
    s,
  );
}

/** El IVR está leyendo el monólogo de saldos (no acepta tonos). */
function isMonologue(s: string): boolean {
  return /saldo\s+disponible|saldo\s+a\s+pagar|pago\s+para\s+no\s+generar\s+intereses/i.test(s);
}

/** Terminó el monólogo y abrió el menú. OJO: no sirve "marca 2". */
function isContinueCue(s: string): boolean {
  return /para\s+continuar|marca\s*3\b|marca\s+tres\b/i.test(s);
}

// ── Función principal ────────────────────────────────────────────────────────

export function buildSaldoTwiml(params: {
  inputs: { card: string; accessCode: string; seed: string };
  speech: string;
  state: SaldoState | null;
  actionBaseUrl: string;
}): BuildSaldoResult {
  const { inputs, speech, actionBaseUrl } = params;
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();

  // Los defaults van primero: el estado persistido puede venir parcial y sin
  // `phase` el switch cae en `default` y la llamada nunca avanza.
  const state: SaldoState = {
    ...initialSaldoState(),
    ...params.state,
    retries: { ...params.state?.retries },
  };

  if (state.phase === "done") {
    response.hangup();
    return { xml: response.toString(), state, finished: true };
  }

  const listen = (timeout?: number | "auto"): void =>
    listenThen(response, actionBaseUrl, timeout);

  const go = (): BuildSaldoResult => ({
    xml: response.toString(),
    state,
    finished: false,
  });

  const finish = (succeeded: boolean, reason?: SaldoFailReason): BuildSaldoResult => {
    response.hangup();
    state.phase = "done";
    state.succeeded = succeeded;
    if (!succeeded) state.failReason = reason ?? "unknown";
    return { xml: response.toString(), state, finished: true };
  };

  const play = (digits: string): void => {
    response.play({ digits: `ww${digits}` });
  };

  const playCode = (digits: string): void => {
    response.play({ digits: `w${digits}` });
  };

  const retry = (key: string, max = 3): boolean => {
    const n = (state.retries[key] ?? 0) + 1;
    state.retries[key] = n;
    return n <= max;
  };

  if (state.phase !== "menu" && isServiceUnavailablePhrase(speech)) {
    return finish(false, "service_unavailable");
  }

  const isTokenOrCodeRejection =
    (state.phase === "code" ||
      state.phase === "token_r1" ||
      state.phase === "token_r2" ||
      state.phase === "token_end") &&
    isRejected(speech);
  // En el monólogo el IVR nombra "ejecutivo" sin transferir.
  if (
    !isTokenOrCodeRejection &&
    state.phase !== "menu" &&
    state.phase !== "monologue" &&
    isTransferPhrase(speech)
  ) {
    return finish(false, "transfer");
  }

  switch (state.phase) {
    case "menu": {
      const menuRetries = state.retries["menu"] ?? 0;
      if (isGreetingFragment(speech) && menuRetries < 3) {
        state.retries["menu"] = menuRetries + 1;
        listen(2.5);
        return go();
      }
      if (!isAccountPrompt(speech) && menuRetries < 4) {
        state.retries["menu"] = menuRetries + 1;
        listen();
        return go();
      }
      response.play({ digits: `wwwwww${inputs.card}` });
      state.phase = "card";
      listen();
      return go();
    }

    case "card": {
      // Algunas tarjetas hacen que el IVR lea un monólogo de saldos antes de
      // aceptar tonos. Si se contesta ahí, el tono se pierde.
      if (isMonologue(speech)) {
        state.phase = "monologue";
        listen(8);
        return go();
      }
      if (isRejected(speech)) {
        if (!retry("card")) return finish(false, "card_rejected");
        response.play({ digits: `wwwwww${inputs.card}` });
        listen();
        return go();
      }
      if (isTokenPrompt(speech)) {
        response.play({ digits: "ww2" });
        state.phase = "token_r1";
        listen();
        return go();
      }
      // La tarjeta no tiene clave → el IVR abre el cuestionario.
      const question = classifyQuestion(speech);
      if (isNoClavePhrase(speech) || (question && question !== "card")) {
        state.pendingQuestionnaire = true;
        return finish(false, "needs_clave");
      }
      const codeToSend = state.liveCode?.value ?? inputs.accessCode;
      if (state.liveCode?.value) delete state.liveCode;
      playCode(codeToSend);
      state.phase = "code";
      listen();
      return go();
    }

    // Monólogo de saldos: solo escuchar. Al oír "para continuar" se marca 3.
    case "monologue": {
      if (isContinueCue(speech)) {
        response.play({ digits: "ww3" });
        state.phase = "after3";
        listen();
        return go();
      }
      if (!retry("monologue", 14)) {
        response.play({ digits: "ww3" });
        state.phase = "after3";
        listen();
        return go();
      }
      listen(8);
      return go();
    }

    // "3" enviado: el IVR pide token o la clave. Mismo camino que tras la
    // tarjeta, sin volver a mandarla.
    case "after3": {
      if (isTokenPrompt(speech)) {
        response.play({ digits: "ww2" });
        state.phase = "token_r1";
        listen();
        return go();
      }
      if (isRejected(speech) && !retry("after3", 3)) {
        return finish(false, "code_rejected");
      }
      const codeToSend = state.liveCode?.value ?? inputs.accessCode;
      if (state.liveCode?.value) delete state.liveCode;
      playCode(codeToSend);
      state.phase = "code";
      listen();
      return go();
    }

    case "token_r1": {
      play(seededDigits(inputs.seed, 3, RANDOM_TOKEN_LENGTH));
      state.phase = "token_r2";
      listen();
      return go();
    }

    case "token_r2": {
      play(seededDigits(inputs.seed, 4, RANDOM_TOKEN_LENGTH));
      state.phase = "token_end";
      listen();
      return go();
    }

    case "token_end": {
      if (isCodePrompt(speech) || isRejected(speech)) {
        const codeToSend = state.liveCode?.value ?? inputs.accessCode;
        if (state.liveCode?.value) delete state.liveCode;
        playCode(codeToSend);
        state.phase = "code";
        listen();
        return go();
      }
      if (!retry("token_end", 4)) return finish(false, "token_exhausted");
      listen();
      return go();
    }

    case "code": {
      if (isRejected(speech)) {
        if (isNoClavePhrase(speech)) {
          state.pendingQuestionnaire = true;
          return finish(false, "needs_clave");
        }
        if (!retry("code", 2)) return finish(false, "code_rejected");
        const codeToSend = state.liveCode?.value ?? inputs.accessCode;
        if (state.liveCode?.value) delete state.liveCode;
        playCode(codeToSend);
        listen();
        return go();
      }
      response.play({ digits: "w1" });
      state.phase = "confirm1";
      listen();
      return go();
    }

    // El token solo se marca si el IVR lo pide: forzarlo con `includeToken`
    // desincroniza cuando el IVR va directo al saldo.
    case "confirm1": {
      if (!retry("confirm1", 3)) return finish(false, "code_rejected");
      if (isTokenPrompt(speech)) {
        state.phase = "token_r1";
        response.play({ digits: "ww2" });
        listen();
        return go();
      }
      response.play({ digits: "w1" });
      state.phase = "balance";
      listen(8);
      return go();
    }

    case "balance": {
      if (/\btu\s+saldo\b/i.test(speech)) {
        const balanceText = speech.trim();
        if (extractAmount(balanceText)) {
          state.balanceText = balanceText;
          return finish(true);
        }
        if (/no\s+se\s+pudo\s+consultar|no\s+fue\s+posible|sin\s+saldo/i.test(balanceText)) {
          return finish(false, "no_balance");
        }
      }
      if (!retry("balance", 1)) {
        if (speech) state.lastSpeech = speech.slice(0, 300);
        return finish(false, "no_balance");
      }
      {
        const g = response.gather({
          input:         ["speech"] as ["speech"],
          speechTimeout: "8",
          timeout:       LISTEN.timeout,
          language:      LISTEN.language,
          action:        actionBaseUrl,
          method:        "POST",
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
    case "transfer":
      return "🥺Lo siento mucho parece que tú tarjeta tiene bloqueo de clave intenta con otra 🙏";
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