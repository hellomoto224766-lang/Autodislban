import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/config", () => ({
  config: { sessionSecret: "report-test-secret" },
}));

const { encryptField } = await import("../lib/crypto");
const { formatReportCardLine, formatReportMetadata, splitReportEntries } =
  await import("./report-format");
const {
  formatReportFailure,
  formatReportSuccess,
  summarizeReportFailure,
} = await import("./report-format");

describe("reporte de consultas", () => {
  it("recupera datos completos desde snapshot cifrado sin signos de dato faltante", () => {
    const snapshot = {
      card: encryptField("4111111111111111")!,
      expiry: encryptField("0427")!,
      cvv: encryptField("123")!,
      rfc: encryptField("ABCD900101XX1")!,
      age: encryptField("35")!,
      name: encryptField("ANA TEST")!,
    };

    expect(formatReportCardLine({
      extension: null,
      cardExpiry: null,
      cardCvv: null,
      cardLast4: "1111",
      reportSnapshot: snapshot,
    })).toBe("4111111111111111|04|27|123");
    expect(formatReportMetadata({
      reportSnapshot: snapshot,
    })).toEqual(["RFC ABCD900101XX1", "EDAD 35", "NOMBRE ANA TEST"]);
  });

  it("no inventa valores cuando el snapshot histórico no existe", () => {
    expect(formatReportCardLine({
      extension: null,
      cardExpiry: null,
      cardCvv: null,
      cardLast4: "1111",
    })).toBe("****1111|??|??|???");
  });

  it("divide reportes grandes entre consultas completas y respeta bytes UTF-8", () => {
    const entries = ["consulta á uno", "consulta dos", "consulta tres"];
    const parts = splitReportEntries(entries, Buffer.byteLength("consulta á uno", "utf8") + 2);

    expect(parts).toEqual(entries);
    expect(parts.every((part) => !part.includes("\n\n"))).toBe(true);
  });

  it("mantiene un reporte pequeño en un solo archivo", () => {
    expect(splitReportEntries(["consulta uno", "consulta dos"], 1_000))
      .toEqual(["consulta uno\n\nconsulta dos"]);
  });

  it("formatea éxito con clave, saldo, retenido y nombre", () => {
    expect(formatReportSuccess({
      username: "@saldosb",
      timestamp: "09:30pm 10/12/26",
      clave: "240200",
      cardLine: "5264246814167499|04|27|073",
      balanceText: "Tu saldo disponible es de cuarenta y cinco mil pesos y 78 centavos. Tu saldo retenido es de 67 pesos y 90 centavos.",
      name: "ANA TEST",
    })).toBe(
      "Consultada por: @saldosb el 09:30pm 10/12/26\n" +
      "Clave 240200\n✅5264246814167499|04|27|073\n" +
      "Saldo: Cuarenta y cinco mil pesos y 78 centavos💰$45,000.78\n" +
      "Retenido🔒$67.90\nANA TEST",
    );
  });

  it("formatea éxito sin retenido ni nombre", () => {
    expect(formatReportSuccess({
      username: "@saldosb",
      timestamp: "09:30pm 10/12/26",
      cardLine: "5264246814167499|04|27|073",
      balanceText: "Tu saldo disponible es de cien pesos.",
    })).toContain("Saldo: Cien pesos");
  });

  it("mapea motivos de fallo sin exponer errores crudos", () => {
    expect(formatReportFailure({
      username: "@saldosb",
      timestamp: "09:30pm 10/12/26",
      cardLine: "5264246814167499|04|27|073",
      reason: "code_rejected",
    })).toBe(
      "No se generó la clave de : @saldosb el 09:30pm 10/12/26\n" +
      "❌ 5264246814167499|04|27|073\n" +
      "la clave de acceso fue rechazada",
    );
    expect(summarizeReportFailure("secret raw error")).toBe("no se pudo completar la consulta");
  });
});