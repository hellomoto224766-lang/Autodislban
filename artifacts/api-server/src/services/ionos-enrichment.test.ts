import { describe, expect, it } from "vitest";
import {
  normalizePersonName,
  selectFirstPersonMatch,
  selectFirstPostalCode,
  selectUniquePersonMatch,
} from "./ionos-enrichment";

describe("IONOS person matching", () => {
  it("normaliza acentos, mayúsculas y espacios", () => {
    expect(normalizePersonName("  José   Muñoz Pérez ")).toBe("JOSE MUNOZ PEREZ");
  });

  it("acepta una única coincidencia aunque cambie el orden del nombre", () => {
    const match = selectUniquePersonMatch([
      {
        nombre: "JOSE LUIS",
        paterno: "MUÑOZ",
        materno: "PEREZ",
        curp: "MUPJ900101HDFRRS01",
        fecnac: "01/01/1990",
        edad: 36,
        calle: "REFORMA",
        ext: "10",
        colonia: "CENTRO",
        cp: "06000",
      },
    ], "MUÑOZ PEREZ JOSE LUIS");

    expect(match).toEqual({
      curp: "MUPJ900101HDFRRS01",
      birthDate: "01/01/1990",
      age: 36,
      address: "REFORMA EXT 10, CENTRO",
      postalCode: "06000",
    });
  });

  it("no adivina cuando hay más de una coincidencia exacta", () => {
    const row = {
      nombre: "MARIA",
      paterno: "LOPEZ",
      materno: "PEREZ",
      curp: "LOPM900101MDFPRR01",
    };
    expect(selectUniquePersonMatch([row, { ...row, curp: "LOPM900101MJCXXX02" }], "MARIA LOPEZ PEREZ"))
      .toBeNull();
  });

  it("devuelve el primer registro cuando se busca CURP solo por nombre", () => {
    const rows = [
      {
        nombre: "MARIA",
        paterno: "LOPEZ",
        materno: "PEREZ",
        curp: "LOPM900101MDFPRR01",
      },
      {
        nombre: "MARIA",
        paterno: "LOPEZ",
        materno: "PEREZ",
        curp: "LOPM900101MJCXXX02",
      },
    ];
    expect(selectFirstPersonMatch(rows, "PEREZ MARIA LOPEZ")?.curp)
      .toBe("LOPM900101MDFPRR01");
  });

  it("usa el código postal de la primera coincidencia del RFC", () => {
    expect(selectFirstPostalCode([
      { cp: "06000" },
      { cp: "44100" },
    ])).toBe("06000");
  });

  it("descarta un código postal ausente o inválido en la primera coincidencia", () => {
    expect(selectFirstPostalCode([{ cp: null }, { cp: "44100" }])).toBeNull();
    expect(selectFirstPostalCode([{ cp: "ABC12" }])).toBeNull();
  });
});