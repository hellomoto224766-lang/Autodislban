import { describe, expect, it } from "vitest";
import {
  formatCurpResults,
  formatCurpNameResult,
  formatCurpNameResults,
  formatDatosResult,
  parseCurpPrefixes,
  parseCurpNameQuery,
  parseCurpNameQueries,
  parseDatosQuery,
} from "./datos-command";

describe("parseDatosQuery", () => {
  it("separa el nombre completo de los primeros 10 caracteres del RFC", () => {
    expect(parseDatosQuery("María López Pérez lopm900101")).toEqual({
      fullName: "María López Pérez",
      rfcPrefix: "LOPM900101",
    });
  });

  it("rechaza RFC incompleto o nombres de una sola palabra", () => {
    expect(parseDatosQuery("MARIA LOPM90010")).toBeNull();
    expect(parseDatosQuery("MARIA LOPM900101")).toBeNull();
  });

  it("reconoce RFC completo antes o después del nombre", () => {
    expect(parseDatosQuery("LOPM900101ABC María López Pérez")).toEqual({
      fullName: "María López Pérez",
      rfcPrefix: "LOPM900101",
    });
    expect(parseDatosQuery("María López Pérez | LOPM900101ABC")).toEqual({
      fullName: "María López Pérez",
      rfcPrefix: "LOPM900101",
    });
  });

  it("extrae nombre y RFC desde texto libre con etiquetas y saltos de línea", () => {
    expect(
      parseDatosQuery(
        "Hola, quiero consultar estos datos:\nRFC: LOPM900101ABC\nNombre completo: María López Pérez",
      ),
    ).toEqual({
      fullName: "María López Pérez",
      rfcPrefix: "LOPM900101",
    });
    expect(
      parseDatosQuery("Nombre es Juan Carlos de la Cruz; RFC = JUCJ850310ABC"),
    ).toEqual({
      fullName: "Juan Carlos de la Cruz",
      rfcPrefix: "JUCJ850310",
    });
  });

  it("no confunde una CURP completa con un RFC", () => {
    expect(
      parseDatosQuery("Nombre: María López Pérez CURP: LOPM900101MDFPRR01"),
    ).toBeNull();
  });

  it("acepta separadores dentro del prefijo y texto natural", () => {
    expect(
      parseDatosQuery("Necesito buscar a ANA SOFÍA MARTÍNEZ con RFC MASA-920415"),
    ).toEqual({
      fullName: "ANA SOFÍA MARTÍNEZ",
      rfcPrefix: "MASA920415",
    });
  });

  it("extrae nombre y RFC de un reporte completo con línea de titular", () => {
    expect(
      parseDatosQuery(
        [
          "💳 5264246814084918|04|27|921",
          "👤CLAUDIA LIZETH MARTIN GARCIA",
          "🎂EDAD: 35 años",
          "💰$48,533.20",
          "RFC: MAGC910806H93",
          "🕑Fecha y hora de consulta: 8:36p.m. 19/09/26",
        ].join("\n"),
      ),
    ).toEqual({
      fullName: "CLAUDIA LIZETH MARTIN GARCIA",
      rfcPrefix: "MAGC910806",
    });
  });
});

describe("parseCurpNameQuery", () => {
  it("acepta un nombre completo sin RFC", () => {
    expect(parseCurpNameQuery("Nombre completo: María López Pérez")).toEqual({
      fullName: "María López Pérez",
    });
  });

  it("acepta una petición natural y rechaza una sola palabra", () => {
    expect(parseCurpNameQuery("buscar curp de JUAN CARLOS PÉREZ")).toEqual({
      fullName: "JUAN CARLOS PÉREZ",
    });
    expect(parseCurpNameQuery("MARÍA")).toBeNull();
  });
});

describe("parseCurpNameQueries", () => {
  it("acepta varios nombres completos, uno por línea", () => {
    expect(parseCurpNameQueries(
      "MARÍA LÓPEZ PÉREZ\nJUAN CARLOS GARCÍA RUIZ",
    )).toEqual([
      { fullName: "MARÍA LÓPEZ PÉREZ" },
      { fullName: "JUAN CARLOS GARCÍA RUIZ" },
    ]);
  });

  it("rechaza todo el lote si una línea no es un nombre completo", () => {
    expect(parseCurpNameQueries("MARÍA LÓPEZ PÉREZ\nJUAN")).toBeNull();
  });
});

describe("formatDatosResult", () => {
  it("muestra únicamente los campos disponibles", () => {
    const text = formatDatosResult("María López Pérez", {
      curp: "LOPM900101MDFPRR01",
      age: 36,
      postalCode: "01234",
    });
    expect(text).toContain("MARÍA LÓPEZ PÉREZ");
    expect(text).toContain("LOPM900101MDFPRR01");
    expect(text).toContain("36 años");
    expect(text).not.toContain("Domicilio:");
  });
});

describe("parseCurpPrefixes", () => {
  it("acepta varios RFC10, normaliza y elimina duplicados", () => {
    expect(parseCurpPrefixes("lopm900101  JEBC520503 lopm900101")).toEqual([
      "LOPM900101",
      "JEBC520503",
    ]);
  });

  it("acepta RFC completos y consulta con sus primeros 10 caracteres", () => {
    expect(parseCurpPrefixes("LOPM900101ABC JEBC520503PZ4")).toEqual([
      "LOPM900101",
      "JEBC520503",
    ]);
  });

  it("deduplica RFC10 y RFC completo que corresponden al mismo prefijo", () => {
    expect(parseCurpPrefixes("LOPM900101 LOPM900101ABC")).toEqual([
      "LOPM900101",
    ]);
  });

  it("extrae RFC desde texto libre, etiquetas y separadores", () => {
    expect(
      parseCurpPrefixes(
        "Buscar estos datos:\nNombre: María López, RFC: LOPM-900101\nOtro RFC=JEBC520503PZ4.",
      ),
    ).toEqual(["LOPM900101", "JEBC520503"]);
  });

  it("ignora texto que no sea RFC y rechaza si no encuentra ninguno", () => {
    expect(parseCurpPrefixes("LOPM900101 texto libre INVALIDO")).toEqual([
      "LOPM900101",
    ]);
    expect(parseCurpPrefixes("solo texto sin identificadores")).toBeNull();
    expect(parseCurpPrefixes("LOPM900101AB")).toBeNull();
  });

  it("no extrae un RFC parcial desde una CURP completa", () => {
    expect(parseCurpPrefixes("CURP: LOPM900101MDFPRR01")).toBeNull();
  });
});

describe("formatCurpResults", () => {
  it("distingue encontrados, inexistentes y ambiguos", () => {
    const text = formatCurpResults([
      { rfcPrefix: "LOPM900101", status: "found", curp: "LOPM900101MDFPRR01" },
      { rfcPrefix: "JEBC520503", status: "not_found" },
      { rfcPrefix: "ABCD010101", status: "ambiguous" },
    ]);
    expect(text).toContain("LOPM900101 → LOPM900101MDFPRR01");
    expect(text).toContain("JEBC520503 → no encontrado");
    expect(text).toContain("ABCD010101 → varias coincidencias");
  });
});

describe("formatCurpNameResult", () => {
  it("muestra el nombre y el primer CURP encontrado", () => {
    const text = formatCurpNameResult("María López Pérez", {
      curp: "LOPM900101MDFPRR01",
    });
    expect(text).toContain("MARÍA LÓPEZ PÉREZ");
    expect(text).toContain("LOPM900101MDFPRR01");
  });
});

describe("formatCurpNameResults", () => {
  it("muestra una línea por consulta y conserva el orden recibido", () => {
    const text = formatCurpNameResults([
      {
        fullName: "María López Pérez",
        status: "found",
        person: { curp: "LOPM900101MDFPRR01" },
      },
      { fullName: "Juan Pérez López", status: "not_found", person: null },
      { fullName: "Ana Pérez López", status: "unavailable", person: null },
    ]);
    expect(text).toBe([
      "LOPM900101MDFPRR01",
      "NO ENCONTRADO",
      "NO DISPONIBLE",
    ].join("\n"));
  });
});