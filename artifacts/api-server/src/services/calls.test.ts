import { beforeEach, describe, expect, it, vi } from "vitest";

// Config falsa: valores mínimos para construir la llamada.
vi.mock("../lib/config", () => ({
  config: {
    publicBaseUrl: "https://example.com",
    twilio: {
      accountSid: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      authToken: "test-token",
      phoneNumber: "+15550000000",
    },
  },
}));

// El cifrado en reposo se prueba aparte; aquí solo verificamos el borrado.
vi.mock("../lib/crypto", () => ({
  encryptField: (v: string | null | undefined) => (v ? `enc:${v}` : null),
}));

// La línea siempre está configurada en estas pruebas.
vi.mock("./config-store", () => ({
  getIvrLine: vi.fn(() => Promise.resolve("+525512345678")),
}));

// Registra los `set(...)` de los UPDATE para inspeccionarlos.
let mockUpdateCalls: Array<Record<string, unknown>> = [];

vi.mock("@workspace/db", () => ({
  db: {
    insert: () => ({
      values: () => ({
        returning: () => Promise.resolve([{ id: 1 }]),
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: () => {
          mockUpdateCalls.push(values);
          return {
            returning: () => Promise.resolve([{ id: 1 }]),
          };
        },
      }),
    }),
  },
  callLogsTable: { id: "id" },
}));

// El cliente de Twilio se controla por prueba (éxito o fallo).
const createCall = vi.fn();
vi.mock("../twilio/client", () => ({
  getTwilioClient: () => ({ calls: { create: createCall } }),
}));

const { initiateCall } = await import("./calls");

beforeEach(() => {
  mockUpdateCalls = [];
  vi.clearAllMocks();
});

describe("initiateCall (flujo de clave)", () => {
  const claveParams = {
    telegramUserId: "1",
    chatId: "2",
    extension: "4111111111111111",
    includeToken: false,
    callType: "clave" as const,
    cardExpiry: "1230",
    cardCvv: "123",
    birthDate: "01011990",
    age: "35",
    postalCode: "10001",
    phone: "9991779789",
  };

  it("borra los datos sensibles (incluida la tarjeta) si falla la creación de la llamada", async () => {
    createCall.mockRejectedValueOnce(new Error("twilio down"));

    await expect(initiateCall(claveParams)).rejects.toThrow("twilio down");

    // El UPDATE de error debe nulificar la tarjeta y el resto de datos sensibles.
    const errored = mockUpdateCalls.find((c) => c["status"] === "error");
    expect(errored).toBeDefined();
    expect(errored!["extension"]).toBeNull();
    expect(errored!["cardCvv"]).toBeNull();
    expect(errored!["cardExpiry"]).toBeNull();
    expect(errored!["birthDate"]).toBeNull();
    expect(errored!["age"]).toBeNull();
    expect(errored!["postalCode"]).toBeNull();
    expect(errored!["cardPhone"]).toBeNull();
  });
});
