import { advance, initialState } from "./menu.mjs";

console.log("SIMULACIÓN LOCAL — no envía tonos ni inicia llamadas.");
let state = initialState();
while (state.phase === "menu") {
  const result = advance(state);
  console.log(`Selección simulada: ${result.event.value}`);
  state = result.state;
}
console.log("Cuestionario de ejemplo: ¿Cuál es tu color favorito?");
