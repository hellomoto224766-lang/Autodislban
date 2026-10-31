import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  row: { id: 5, status: "initiated", callSid: null } as Record<string, any>,
  create: vi.fn(),
  fetch: vi.fn().mockResolvedValue({ status: "queued" }),
  update: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../lib/config", () => ({
  config: {
    publicBaseUrl: "https://example.invalid",
    twilio: { accountSid: "synthetic", authToken: "synthetic", phoneNumber: "+15550000000" },
  },
}));
vi.mock("../lib/crypto", () => ({ encryptField: (value: unknown) => value }));
vi.mock("../lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("./config-store", () => ({ getIvrLine: async () => "+15551234567" }));
vi.mock("@workspace/db", () => ({
  callLogsTable: { id: "id", status: "status", callSid: "callSid" },
  db: {
    update: () => ({
      set: (patch: Record<string, unknown>) => ({
        where: (predicate: (row: Record<string, unknown>) => boolean) => {
          const claimed = predicate(h.row);
          if (claimed) Object.assign(h.row, patch);
          return {
            returning: async () => claimed ? [{ id: h.row.id }] : [],
          };
        },
      }),
    }),
  },
}));
vi.mock("drizzle-orm", () => ({
  eq: (key: string, value: unknown) => (row: Record<string, unknown>) => row[key] === value,
  and: (...tests: Array<(row: Record<string, unknown>) => boolean>) =>
    (row: Record<string, unknown>) => tests.every((test) => test(row)),
}));
vi.mock("../twilio/client", () => ({
  getTwilioClient: () => ({
    calls: Object.assign(
      (_sid: string) => ({ fetch: h.fetch, update: h.update }),
      { create: h.create },
    ),
  }),
}));

const { startReservedWebCall } = await import("./calls");

beforeEach(() => {
  h.row = { id: 5, status: "initiated", callSid: null };
  h.create.mockReset();
  h.fetch.mockReset().mockResolvedValue({ status: "queued" });
  h.update.mockReset().mockResolvedValue(undefined);
});

describe("reserved call cancellation race", () => {
  it("does not attach or report a provider call created after cancellation", async () => {
    let finishCreate!: (call: { sid: string }) => void;
    h.create.mockImplementationOnce(() => new Promise((resolve) => {
      finishCreate = resolve;
    }));

    const pending = startReservedWebCall({
      id: 5,
      callType: "saldo",
      callToken: "synthetic-token",
      lineNumber: "+15551234567",
    } as any);
    h.row.status = "canceled";
    finishCreate({ sid: "CA-synthetic-late" });

    await expect(pending).rejects.toThrow("cancelada");
    expect(h.row.status).toBe("canceled");
    expect(h.row.callSid).toBeNull();
    expect(h.update).toHaveBeenCalledWith({ status: "canceled" });
  });
});
