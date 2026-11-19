import { describe, expect, it } from "vitest";
import {
  buildClaveTwiml,
  initialClaveState,
  normalizeExpiry,
  classifyQuestion,
  FIXED_CLAVE_NIP,
  FIXED_CLAVE_CP,
  FIXED_CLAVE_PHONE,
  type ClaveInputs,
  type ClaveState,
} from "./clave";

const INPUTS: ClaveInputs = {
  card: "4111111111111111",
  expiry: "3/27",
  cvv: "123",
  nip: FIXED_CLAVE_NIP,
  birthDate: "13101998",
  age: "28",
  postalCode: FIXED_CLAVE_CP,
  phone: FIXED_CLAVE_PHONE,
};

const CLAVE = "240200";

function run(state: ClaveState, speech: string, inputs: ClaveInputs = INPUTS) {
  return buildClaveTwiml({
    inputs,
    includeToken: false,
    newClave: CLAVE,
    speechResult: speech,
    actionBaseUrl: "https://x/y",
    seed: "t",
    state,
  });
}

function q(): ClaveState {
  const s = initialClaveState();
  s.phase = "questionnaire";
  return s;
}

const COMPRA =
  "En los últimos cinco días realizaste alguna compra en comercio físico para sí marca uno para no marca dos.";
const AUTO =
  "Tienes algún crédito automotriz vigente con Banorte para sí marca uno para no marca dos.";

describe("prefijo", () => {
  it("marca 5, luego 2 y pasa a questionnaire", () => {
    const s = initialClaveState();
    s.phase = "prefix";
    const r1 = run(s, "bienvenido");
    expect(r1.xml).toContain('digits="5"');
    const r2 = run(r1.state, "continua");
    expect(r2.xml).toContain('digits="2"');
    const r3 = run(r2.state, "continua");
    expect(r3.state.phase).toBe("questionnaire");
  });
});

describe("datos de tarjeta", () => {
  it("manda la tarjeta sin pausa", () => {
    const r = run(q(), "captura tu número de cuenta plástico cliente o crédito");
    expect(r.xml).toContain(`digits="${INPUTS.card}"`);
  });

  it("normaliza el vencimiento a MMAA", () => {
    expect(normalizeExpiry("3/27")).toBe("0327");
    expect(normalizeExpiry("12/2027")).toBe("1227");
    const r = run(q(), "marca la fecha de vencimiento dos dígitos el mes y dos el año");
    expect(r.xml).toContain('digits="0327"');
  });

  it("manda el CVV", () => {
    const r = run(q(), "marca el ccv de tres dígitos de la parte posterior");
    expect(r.xml).toContain('digits="123"');
  });
});

describe("datos personales", () => {
  it("manda la fecha del RFC en DDMMAAAA", () => {
    const r = run(q(), "marca tu fecha de nacimiento dos dígitos día dos mes cuatro año");
    expect(r.xml).toContain('digits="13101998"');
  });

  it("manda la edad", () => {
    const r = run(q(), "cuál es tu edad al día de hoy");
    expect(r.xml).toContain('digits="28"');
  });

  it("manda el NIP fijo", () => {
    const r = run(q(), "captura el nip de tu tarjeta");
    expect(r.xml).toContain(`digits="${FIXED_CLAVE_NIP}"`);
  });

  it("manda el CP fijo", () => {
    const r = run(q(), "marca tu código postal de cinco dígitos");
    expect(r.xml).toContain(`digits="${FIXED_CLAVE_CP}"`);
  });

  it("manda el teléfono fijo", () => {
    const r = run(q(), "marca el número de teléfono con el que te registraste");
    expect(r.xml).toContain(`digits="${FIXED_CLAVE_PHONE}"`);
  });
});

describe("preguntas de sí y no", () => {
  it("espera la segunda opción y luego contesta", () => {
    const early = run(q(), "En los últimos cinco días realizaste alguna compra para sí marca uno");
    expect(early.xml).toContain("<Redirect");
    const full = run(early.state, "para no marca dos.");
    expect(full.xml).toContain('digits="2"');
  });

  it("compra es 2 en el primer combo", () => {
    const r = run(q(), COMPRA);
    expect(r.xml).toContain('digits="2"');
  });

  it("en el segundo combo otras tarjetas es 1", () => {
    const s = q();
    s.comboIndex = 1;
    const r = run(s, "maneja otras tarjetas para sí marca uno para no marca dos");
    expect(r.xml).toContain('digits="1"');
  });

  it("banca es 1 si hubo token y 2 si no", () => {
    const con = q();
    con.attempts.token = 1;
    expect(run(con, "cuentas con banca en línea para sí marca uno para no marca dos").xml)
      .toContain('digits="1"');
    expect(run(q(), "cuentas con banca en línea para sí marca uno para no marca dos").xml)
      .toContain('digits="2"');
  });
});

describe("reintentos", () => {
  it("información incorrecta avanza de combo", () => {
    const s = q();
    s.lastKey = "compra";
    const r = run(s, "la información que proporcionó no es correcta");
    expect(r.state.comboIndex).toBe(1);
    expect(r.xml).toContain("<Redirect");
  });

  it("información incorrecta en la última pregunta cuelga", () => {
    const s = q();
    s.lastKey = "automotriz";
    const r = run(s, "la información que proporcionó no es correcta");
    expect(r.xml).toContain("<Hangup");
  });

  it("al agotar los seis combos cuelga", () => {
    const s = q();
    s.lastKey = "compra";
    s.comboIndex = 5;
    const r = run(s, "la información que proporcionó no es correcta");
    expect(r.xml).toContain("<Hangup");
  });

  it("respuesta no recibida reenvía el mismo valor", () => {
    const s = q();
    s.lastKey = "cvv";
    const r = run(s, "tu respuesta no fue recibida");
    expect(r.xml).toContain('digits="123"');
    expect(r.state.captureRetries).toBe(1);
  });

  it("al cuarto fallo de captura cuelga", () => {
    const s = q();
    s.lastKey = "cvv";
    s.captureRetries = 3;
    const r = run(s, "tu respuesta no fue recibida");
    expect(r.xml).toContain("<Hangup");
  });
});

describe("baile del token", () => {
  it("arranca con 2 y no colgó", () => {
    const r = run(q(), "para capturar tu token celular marca 2");
    expect(r.xml).toContain('digits="2"');
    expect(r.state.tokenDancing).toBe(true);
  });

  it("sale del baile con la frase de rendición sin colgar", () => {
    const s = q();
    s.tokenDancing = true;
    s.tokenDancingCount = 2;
    s.attempts.token = 1;
    const r = run(s, "lo sentimos no podemos continuar sin una respuesta válida");
    expect(r.xml).not.toContain("<Hangup");
    expect(r.state.tokenDancing).toBe(false);
  });

  it("la explicación del IVR tampoco cuelga", () => {
    const s = q();
    s.attempts.token = 2;
    const r = run(s, "le recordamos que su clave de acceso es la llave que le permite acceder");
    expect(r.xml).not.toContain("<Hangup");
  });
});

describe("transferencia", () => {
  it("cuelga si el texto no es pregunta", () => {
    const r = run(q(), "en un momento serás atendido por uno de nuestros ejecutivos");
    expect(r.xml).toContain("<Hangup");
  });

  it("no cuelga si el texto trae pregunta", () => {
    const r = run(q(), `${AUTO} lo sentimos no podemos continuar serás atendido por un ejecutivo`);
    expect(r.xml).not.toContain("<Hangup");
    expect(r.xml).toContain('digits="2"');
  });
});

describe("clave nueva", () => {
  it("manda la clave y pasa a confirmar", () => {
    const r = run(q(), "marca tu clave de seis dígitos no puede ser igual a la anterior");
    expect(r.xml).toContain(`digits="${CLAVE}"`);
    expect(r.state.phase).toBe("confirm");
  });

  it("confirmar reenvía la clave y pasa a verificar", () => {
    const s = q();
    s.phase = "confirm";
    const r = run(s, "captura de nuevo tu clave");
    expect(r.xml).toContain(`digits="${CLAVE}"`);
    expect(r.state.phase).toBe("verify");
  });

  it("verificar con éxito marca la llamada", () => {
    const s = q();
    s.phase = "verify";
    const r = run(s, "su clave ha sido creada exitosamente");
    expect(r.state.succeeded).toBe(true);
  });
});

describe("clasificador", () => {
  it("reconoce las preguntas", () => {
    expect(classifyQuestion("marca tu código postal")).toBe("cp");
    expect(classifyQuestion("tienes crédito automotriz")).toBe("automotriz");
    expect(classifyQuestion("blah")).toBe(null);
  });
});
