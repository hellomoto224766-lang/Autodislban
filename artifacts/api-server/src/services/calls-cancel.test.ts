import { beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("../lib/crypto", () => ({
  encryptField: (value: string | null | undefined) => value ?? null,
}));
vi.mock("../lib/logger", () => ({
  logger: { warn: vi.fn() },
}));
vi.mock("./config-store", () => ({
  getIvrLine: vi.fn(() => Promise.resolve("+525512345678")),
}));

let rows: Array<Record<string, unknown>> = [];
let claimed: Array<Record<string, unknown>> = [];
let updateValues: Record<string, unknown> | undefined;

vi.mock("@workspace/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve(rows),
        }),
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updateValues = values;
        return {
          where: () => ({
            returning: () => Promise.resolve(claimed),
          }),
        };
      },
    }),
  },
  callLogsTable: {
    id: "id",
    callSid: "callSid",
    telegramUserId: "telegramUserId",
    status: "status",
  },
}));

const updateCall = vi.fn(() => Promise.resolve());
const fetchCall = vi.fn(() => Promise.resolve({ status: "in-progress" }));
const calls = vi.fn(() => ({ update: updateCall, fetch: fetchCall }));
vi.mock("../twilio/client", () => ({
  getTwilioClient: () => ({ calls }),
}));

const { cancelOwnedCall } = await import("./calls");

beforeEach(() => {
  rows = [];
  claimed = [];
  updateValues = undefined;
  vi.clearAllMocks();
});

describe("cancelOwnedCall", () => {
  const sid = "CA1234567890abcdef1234567890abcdef";
  const log = {
    id: 7,
    callSid: sid,
    telegramUserId: "100",
    chatId: "100",
    cardLast4: "1111",
    status: "initiated",
  };

  it("marca el pedido cancelado, borra datos sensibles y termina la llamada", async () => {
    rows = [log];
    claimed = [{ ...log, status: "canceled" }];

    const result = await cancelOwnedCall(sid, "100");

    expect(result.outcome).toBe("canceled");
    expect(updateValues).toMatchObject({
      status: "canceled",
      extension: null,
      cardCvv: null,
      newClave: null,
    });
    expect(calls).toHaveBeenCalledWith(sid);
    expect(updateCall).toHaveBeenCalledWith({ status: "completed" });
  });

  it("usa canceled cuando Twilio todavía tiene la llamada en cola", async () => {
    rows = [log];
    claimed = [{ ...log, status: "canceled" }];
    fetchCall.mockResolvedValueOnce({ status: "queued" });

    const result = await cancelOwnedCall(sid, "100");

    expect(result.outcome).toBe("canceled");
    expect(updateCall).toHaveBeenCalledWith({ status: "canceled" });
  });

  it("no cancela una llamada que no pertenece al usuario", async () => {
    rows = [];

    const result = await cancelOwnedCall(sid, "999");

    expect(result.outcome).toBe("not_found");
    expect(calls).not.toHaveBeenCalled();
  });

  it("un botón viejo no vuelve a cancelar una llamada terminada", async () => {
    rows = [{ ...log, status: "completed" }];

    const result = await cancelOwnedCall(sid, "100");

    expect(result.outcome).toBe("already_finished");
    expect(calls).not.toHaveBeenCalled();
  });

  it("permite cancelar la transición pendiente de clave a saldo", async () => {
    rows = [{
      ...log,
      callType: "clave",
      status: "completed",
      questionState: { pendingSaldo: true, succeeded: true },
    }];
    claimed = [{ ...rows[0], status: "canceled" }];

    const result = await cancelOwnedCall(sid, "100");

    expect(result.outcome).toBe("canceled");
    expect(calls).toHaveBeenCalledWith(sid);
  });
});