import { describe, expect, it } from "vitest";
import { ageFromBirthDate, parseMasaldoLine, parseSaldoLine } from "./card-input";

describe("parseMasaldoLine cardholder metadata", () => {
  it("parses the pipe-delimited example and excludes LIVE/RFC from the name", () => {
    const parsed = parseMasaldoLine(
      "5264246814080783|04|27|550|LIVE|JEBC520503PZ4|MARIA DE LA CRUZ DEL JEAN BELTRAN",
    );

    expect(parsed).toMatchObject({
      card: "5264246814080783",
      expiry: "04/27",
      cvv: "550",
      rfc: "JEBC520503PZ4",
      cardholderName: "MARIA DE LA CRUZ DEL JEAN BELTRAN",
    });
    expect(parsed?.cardholderName).not.toContain("LIVE");
    expect(parsed?.cardholderName).not.toContain("JEBC520503PZ4");
    expect(parsed?.age).toBe(ageFromBirthDate(parsed!.birthDate));
  });

  it("parses the space-delimited LIVE example and keeps the full name", () => {
    const parsed = parseMasaldoLine(
      "5264246814080783|04|27|550|LIVE JEBC520503PZ4 MARIA DE LA CRUZ DEL JEAN BELTRAN",
    );

    expect(parsed?.cardholderName).toBe("MARIA DE LA CRUZ DEL JEAN BELTRAN");
    expect(parsed?.rfc).toBe("JEBC520503PZ4");
    expect(parsed?.age).toBe(ageFromBirthDate(parsed!.birthDate));
  });

  it("preserves the legacy RFC-only format without inventing a name", () => {
    const parsed = parseMasaldoLine("5264246814080783|04|27|550 JEBC520503PZ4");

    expect(parsed).toBeDefined();
    expect(parsed?.cardholderName).toBeUndefined();
    expect(parsed?.postalCode).toBe("86250");
    expect(parsed?.age).toBe(ageFromBirthDate(parsed!.birthDate));
  });
});

describe("parseSaldoLine", () => {
  it("accepts bare cards and complete card lines", () => {
    expect(parseSaldoLine("5264246814080783")).toEqual({ card: "5264246814080783" });
    expect(parseSaldoLine("5264246814080783|04|27|550")).toMatchObject({
      card: "5264246814080783",
      expiry: "04/27",
      cvv: "550",
    });
  });

  it("preserves optional LIVE, RFC and name metadata", () => {
    expect(parseSaldoLine(
      "5264246814080783/04/2027/550 LIVE JEBC520503PZ4 MARIA DE LA CRUZ",
    )).toMatchObject({
      card: "5264246814080783",
      expiry: "04/27",
      cvv: "550",
      rfc: "JEBC520503PZ4",
      cardholderName: "MARIA DE LA CRUZ",
    });
  });
});