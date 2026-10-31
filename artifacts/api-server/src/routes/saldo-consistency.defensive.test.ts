import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// This suite uses only an in-memory call row and synthetic provider responses.
// Both IVR state machines are blocked unless the test explicitly mocks a result.
const h = vi.hoisted(() => ({
  row: {} as Record<string, any>,
  signature: false,
  result: {} as any,
  build: vi.fn(),
  send: vi.fn().mockResolvedValue(true),
  audio: vi.fn().mockResolvedValue(undefined),
  prompt: vi.fn().mockResolvedValue(undefined),
  initiate: vi.fn().mockResolvedValue("CA-synthetic-child"),
  cancel: vi.fn().mockResolvedValue({ outcome: "canceled" }),
  batch: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

vi.mock("drizzle-orm", () => ({
  eq: (key: string, value: unknown) => (row: any) =>
    value && typeof value === "object" ? deepEqual(row[key], value) : row[key] === value,
  ne: (key: string, value: unknown) => (row: any) => row[key] !== value,
  isNull: (key: string) => (row: any) => row[key] == null,
  and: (...tests: Array<(row: any) => boolean>) => (row: any) => tests.every((test) => test(row)),
}));

vi.mock("@workspace/db", () => ({
  callLogsTable: {
    id: "id", callSid: "callSid", callToken: "callToken", status: "status",
    questionState: "questionState",
  },
  db: {
    select: () => ({
      from: () => ({
        where: (predicate: (row: any) => boolean) => ({
          limit: async () => predicate(h.row) ? [structuredClone(h.row)] : [],
        }),
      }),
    }),
    update: () => ({
      set: (patch: Record<string, unknown>) => ({
        where: (predicate: (row: any) => boolean) => {
          const claimed = predicate(h.row);
          if (claimed) Object.assign(h.row, structuredClone(patch));
          return {
            returning: async () => claimed ? [{ id: h.row.id }] : [],
          };
        },
      }),
    }),
  },
}));

vi.mock("../lib/config", () => ({
  config: {
    publicBaseUrl: "https://example.invalid",
    ivrAccessCode: "synthetic",
    get validateTwilioSignature() { return h.signature; },
    twilio: {
      accountSid: "synthetic-account",
      authToken: "synthetic-auth",
      phoneNumber: "+15550000000",
    },
  },
}));
vi.mock("../lib/logger", () => ({ logger: h.logger }));
vi.mock("../lib/crypto", () => ({
  encryptField: (value: unknown) => value,
  decryptField: (value: unknown) => value,
}));
vi.mock("../twilio/saldo", () => ({
  buildSaldoTwiml: h.build,
  initialSaldoState: () => ({ phase: "menu", retries: {}, succeeded: false }),
  saldoFailureMessage: () => "Consulta fallida sintética",
}));
vi.mock("../twilio/clave", () => ({
  buildClaveTwiml: () => { throw new Error("Clave navigation is forbidden in this suite"); },
  initialClaveState: () => ({}),
  isTransferPhrase: () => false,
  CLAVE_COMBINATIONS: [],
  MAX_CLAVE_CALL_ATTEMPTS: 0,
}));
vi.mock("../services/config-store", () => ({
  getIvrAccessCode: async () => "synthetic",
  getTwilioFromNumbers: async () => [],
}));
vi.mock("../services/access", () => ({
  getUserDefaultClave: async () => null,
  refundSaldoCreditOnce: vi.fn().mockResolvedValue(true),
  refundUserCredits: vi.fn(),
  deductUserCredits: vi.fn(),
}));
vi.mock("../services/calls", () => ({
  initiateCall: h.initiate,
  cancelOwnedCall: h.cancel,
}));
vi.mock("../twilio/client", () => ({
  getTwilioClient: () => { throw new Error("Unexpected provider access"); },
}));
vi.mock("../services/transcription", () => ({ transcribeAudio: async () => "" }));
vi.mock("../services/balance", () => ({
  extractBalanceText: () => "",
  extractRetainedBalanceText: () => "",
  extractAmount: (text: string) => /\d+\s*pesos/i.test(text) ? "$10" : null,
  trimBalanceAudio: async (audio: Buffer) => audio,
  formatBalanceMessage: () => "Resultado sintético",
}));
vi.mock("../telegram/bot", () => ({
  bot: { telegram: { sendAudio: h.audio } },
  sendMessageQueued: h.send,
  sendDataLookupPrompt: h.prompt,
  startCallProgress: vi.fn(),
  stopCallProgress: vi.fn(),
  transitionCallProgress: vi.fn(),
  retainCallProgress: vi.fn(),
  notifyMasaldoComboEnd: vi.fn(),
  notifyMassCallEnd: h.batch,
  markCardBlocked: vi.fn(),
}));

const { default: router } = await import("./twilio");
const localFetch = globalThis.fetch.bind(globalThis);
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use("/api", router);
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/twilio`;
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
    if (String(url).startsWith(baseUrl)) return localFetch(url, options);
    if (String(url) === "https://api.twilio.com/synthetic-recording.mp3") {
      return new Response(new Uint8Array([0, 1, 2]));
    }
    throw new Error("External network forbidden by test");
  }));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve));
}

async function post(path: string, body: Record<string, string> = {}): Promise<Response> {
  const response = await fetch(`${baseUrl}/${path}`, {
    method: "POST",
    body: new URLSearchParams(body),
  });
  await response.text();
  await flush();
  return response;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.signature = false;
  h.row = {
    id: 1,
    callSid: "CA-synthetic-owner",
    callToken: "synthetic-callback",
    telegramUserId: "700",
    chatId: "700",
    callType: "saldo",
    status: "initiated",
    cardLast4: "0000",
    questionState: { phase: "balance", retries: {}, succeeded: false },
  };
  h.result = {
    xml: "<Response><Hangup/></Response>",
    finished: true,
    state: {
      phase: "done",
      retries: {},
      succeeded: true,
      balanceText: "Tu saldo es de 10 pesos.",
    },
  };
  h.build.mockImplementation(() => structuredClone(h.result));
  h.send.mockResolvedValue(true);
  h.audio.mockResolvedValue(undefined);
  h.initiate.mockResolvedValue("CA-synthetic-child");
});

describe("saldo consistency: simulated callbacks", () => {
  it("D1: duplicate voice callbacks deliver the result once", async () => {
    await post("twiml?t=synthetic-callback");
    await post("twiml?t=synthetic-callback");
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.row.status).toBe("completed");
  });

  it("D2: duplicate failed status callbacks notify only once", async () => {
    await post("status", { CallSid: h.row.callSid, CallStatus: "failed" });
    await post("status", { CallSid: h.row.callSid, CallStatus: "failed" });
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.row.status).toBe("failed");
  });

  it("D3: a late failure cannot overwrite a successful result", async () => {
    await post("twiml?t=synthetic-callback");
    await post("status", { CallSid: h.row.callSid, CallStatus: "failed" });
    expect(h.row.status).toBe("completed");
  });

  it("D4: audio without a detected balance does not count as success", async () => {
    await post("recording", {
      CallSid: h.row.callSid,
      RecordingUrl: "https://api.twilio.com/synthetic-recording",
    });
    expect(h.audio).toHaveBeenCalledTimes(1);
    expect(h.row.status).toBe("failed");
    expect(h.batch).toHaveBeenCalledWith(h.row.chatId, h.row.callSid, false, "no_balance");
  });

  it("D5: repeated recording callbacks do not resend audio", async () => {
    h.row.questionState = {
      phase: "done", retries: {}, succeeded: true, balanceText: "Tu saldo es de 10 pesos.",
    };
    const callback = {
      CallSid: h.row.callSid,
      RecordingUrl: "https://api.twilio.com/synthetic-recording",
    };
    await post("recording", callback);
    await post("recording", callback);
    expect(h.audio).toHaveBeenCalledTimes(1);
  });

  it("D6: a token callback cannot be replayed with a different CallSid", async () => {
    await post("twiml?t=synthetic-callback", { CallSid: "CA-other-call" });
    expect(h.build).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("D7: completed transport without a result reaches a failed terminal state", async () => {
    await post("status", { CallSid: h.row.callSid, CallStatus: "completed" });
    expect(h.row.status).toBe("failed");
    expect(h.row.questionState.succeeded).toBe(false);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it("D8: concurrent voice callbacks claim the result once", async () => {
    await Promise.all([
      post("twiml?t=synthetic-callback"),
      post("twiml?t=synthetic-callback"),
    ]);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.row.status).toBe("completed");
  });

  it("D9: repeated parent completion starts one child call", async () => {
    h.row.callType = "clave";
    h.row.status = "completed";
    h.row.questionState = { phase: "done", succeeded: true, pendingSaldo: true };
    const callback = { CallSid: h.row.callSid, CallStatus: "completed" };
    await post("status", callback);
    await post("status", callback);
    expect(h.initiate).toHaveBeenCalledTimes(1);
  });

  it("D10: stale balance text in a failed state does not deliver success", async () => {
    h.result.state.succeeded = false;
    h.result.state.failReason = "unknown";
    await post("twiml?t=synthetic-callback");
    expect(h.row.status).toBe("failed");
    expect(h.send).toHaveBeenCalledWith(h.row.chatId, "Consulta fallida sintética");
    expect(h.batch).toHaveBeenCalledWith(h.row.chatId, h.row.callSid, false, "unknown");
  });

  it("does not finalize a successful result if cancellation wins during delivery", async () => {
    let finishDelivery!: (delivered: boolean) => void;
    h.send.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
      finishDelivery = resolve;
    }));
    await post("twiml?t=synthetic-callback");
    h.row.status = "canceled";
    h.row.questionState = { canceledByUser: true };
    finishDelivery(true);
    await flush();
    expect(h.row.status).toBe("canceled");
    expect(h.batch).not.toHaveBeenCalledWith(h.row.chatId, h.row.callSid, true);
  });

  it("records delivery failure separately from a recognized result", async () => {
    h.send.mockResolvedValueOnce(false);
    await post("twiml?t=synthetic-callback");
    expect(h.row.status).toBe("error");
    expect(h.row.questionState.resultDelivery).toBe("failed");
    expect(h.row.questionState.succeeded).toBe(true);
    expect(h.row.questionState.transportStatus).toBe("completed");
    expect(h.batch).toHaveBeenCalledWith(h.row.chatId, h.row.callSid, true);
  });

  it("cancels a child call created after its parent was canceled during transition", async () => {
    let finishInitiate!: (sid: string) => void;
    h.initiate.mockImplementationOnce(() => new Promise<string>((resolve) => {
      finishInitiate = resolve;
    }));
    h.row.callType = "clave";
    h.row.status = "completed";
    h.row.questionState = { phase: "done", succeeded: true, pendingSaldo: true };
    await post("status", { CallSid: h.row.callSid, CallStatus: "completed" });
    h.row.status = "canceled";
    h.row.questionState = { canceledByUser: true };
    finishInitiate("CA-child-after-cancel");
    await flush();
    expect(h.cancel).toHaveBeenCalledWith("CA-child-after-cancel", h.row.telegramUserId);
    expect(h.row.status).toBe("canceled");
  });

  it("keeps audio-delivery errors separate from the recognized result", async () => {
    h.row.questionState = {
      phase: "done", retries: {}, succeeded: true, balanceText: "Tu saldo es de 10 pesos.",
    };
    h.audio.mockRejectedValue(new Error("synthetic audio transport failure"));
    await post("recording", {
      CallSid: h.row.callSid,
      RecordingUrl: "https://api.twilio.com/synthetic-recording",
    });
    await vi.waitFor(() => {
      expect(h.row.questionState.recordingDelivery).toBe("failed");
    }, { timeout: 7000 });
    expect(h.row.questionState.recordingDelivery).toBe("failed");
    expect(h.row.status).toBe("initiated");
    expect(h.batch).not.toHaveBeenCalledWith(h.row.chatId, h.row.callSid, true);
  }, 10000);
});
