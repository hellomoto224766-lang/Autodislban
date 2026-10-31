import assert from "node:assert/strict";
import { test } from "node:test";
import { advance, initialState } from "./menu.mjs";

test("recorre 5 y 2 en pasos consecutivos antes del cuestionario", () => {
  const start = initialState();
  const first = advance(start);
  const second = advance(first.state);

  assert.deepEqual(start, { phase: "menu", step: 0 });
  assert.deepEqual(first, {
    state: { phase: "menu", step: 1 },
    event: { type: "simulated-selection", value: "5" },
  });
  assert.deepEqual(second, {
    state: { phase: "questionnaire", step: 2 },
    event: { type: "simulated-selection", value: "2" },
  });
});

test("el cuestionario no produce selecciones adicionales", () => {
  const { state } = advance(advance(initialState()).state);
  assert.deepEqual(advance(state), { state, event: null });
});

test("cada simulación empieza de cero y no comparte estado", () => {
  const first = initialState();
  first.step = 1;
  assert.deepEqual(initialState(), { phase: "menu", step: 0 });
});

test("rechaza estados de menú inválidos sin producir eventos", () => {
  for (const state of [
    { phase: "unknown", step: 0 },
    { phase: "menu", step: -1 },
    { phase: "menu", step: 2 },
    { phase: "menu", step: 0.5 },
  ]) {
    assert.throws(() => advance(state), /Estado de simulación inválido/);
  }
});
