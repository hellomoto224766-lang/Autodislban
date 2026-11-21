/**
 * Modelo didáctico sin conexiones, tonos de audio ni datos bancarios.
 * Los eventos son únicamente objetos en memoria; no controlan el bot.
 */
export function initialState() {
  return { phase: "menu", step: 0 };
}

export function advance(state) {
  if (state.phase === "questionnaire") {
    return { state: { ...state }, event: null };
  }
  if (
    state.phase !== "menu" ||
    !Number.isInteger(state.step) ||
    state.step < 0 ||
    state.step > 1
  ) {
    throw new Error("Estado de simulación inválido");
  }

  const selections = ["5", "2"];
  const step = state.step + 1;
  return {
    state: { phase: step === 2 ? "questionnaire" : "menu", step },
    event: { type: "simulated-selection", value: selections[state.step] },
  };
}
