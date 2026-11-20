import { beforeEach, describe, expect, it } from "vitest";
import {
  markFromNumberFailed,
  resetFromNumberCooldowns,
  rotateNumbers,
} from "./outgoing-lines";

describe("rotateNumbers", () => {
  beforeEach(() => resetFromNumberCooldowns());

  it("deja el pool tal cual cuando no hay enfriamientos", () => {
    expect(rotateNumbers(["+1", "+2", "+3"])).toEqual(["+1", "+2", "+3"]);
  });

  it("avanza el cursor en cada llamada", () => {
    rotateNumbers(["+1", "+2", "+3"]);
    expect(rotateNumbers(["+1", "+2", "+3"])[0]).toBe("+2");
  });

  it("manda al final los numeros en enfriamiento", () => {
    markFromNumberFailed("+1");
    const out = rotateNumbers(["+1", "+2", "+3"]);
    expect(out[0]).toBe("+2");
    expect(out[out.length - 1]).toBe("+1");
  });

  it("usa el pool completo si todos estan en enfriamiento", () => {
    markFromNumberFailed("+1");
    markFromNumberFailed("+2");
    expect(rotateNumbers(["+1", "+2"]).sort()).toEqual(["+1", "+2"]);
  });

  it("ignora numeros vacios al marcar", () => {
    markFromNumberFailed(null);
    expect(rotateNumbers(["+1"])).toEqual(["+1"]);
  });
});
