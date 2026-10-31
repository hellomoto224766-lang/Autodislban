import { createHash, createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CallLog } from "@workspace/db";

const mocks = vi.hoisted(() => ({
  authorized: true,
  updateUsername: vi.fn(),
}));

vi.mock("@workspace/db", () => ({
  db: {},
  authorizedUsersTable: {},
  callLogsTable: {},
}));

vi.mock("../telegram/bot", () => ({
  bot: { telegram: { getMe: vi.fn() } },
  isCardBlocked: vi.fn(() => false),
}));

vi.mock("../lib/config", () => ({
  config: {
    sessionSecret: "test-session-secret",
    telegram: {
      botToken: "test-bot-token",
      allowedUserIdsSeed: ["1"],
    },
    twilio: {
      accountSid: "ACtest",
      authToken: "twilio-secret",
      phoneNumber: "+525500000000",
    },
    ivrAccessCode: "123456",
  },
}));

vi.mock("../lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock("../lib/crypto", () => ({ decryptField: vi.fn() }));
vi.mock("../services/access", () => ({
  isAuthorized: vi.fn(async () => mocks.authorized),
  updateUserUsername: mocks.updateUsername,
  deductUserCredits: vi.fn(),
  getUserCredits: vi.fn(),
  getUserDefaultClave: vi.fn(),
  isAdmin: vi.fn(() => false),
  refundUserCredits: vi.fn(),
}));
vi.mock("../services/config-store", () => ({
  getFixedNewClave: vi.fn(),
  getFixedNip: vi.fn(),
  getIvrAccessCode: vi.fn(),
  getTwilioFromNumbers: vi.fn(),
}));
vi.mock("../services/calls", () => ({
  reserveWebCall: vi.fn(),
  startReservedWebCall: vi.fn(),
  NoLineConfiguredError: class NoLineConfiguredError extends Error {},
}));
vi.mock("../twilio/clave", () => ({ initialClaveState: vi.fn(() => ({})) }));
vi.mock("../services/balance", () => ({
  formatBalanceMessage: vi.fn((value: string) => `Saldo: ${value}`),
}));

import webRouter, { webTestHelpers } from "./web";

function telegramHash(data: Record<string, string>): string {
  const checkString = Object.keys(data)
    .sort()
    .map((key) => `${key}=${data[key]}`)
    .join("\n");
  const secret = createHash("sha256").update("test-bot-token").digest();
  return createHmac("sha256", secret).update(checkString).digest("hex");
}

function sessionCookie(userId: string, expiresAt: number): string {
  const payload = `${userId}.${expiresAt}`;
  const encoded = Buffer.from(payload).toString("base64url");
  const signature = createHmac("sha256", "test-session-secret").update(payload).digest("base64url");
  return `web_session=${encodeURIComponent(`${encoded}.${signature}`)}`;
}

function loginStateCookie(state: string, expiresAt: number): string {
  const payload = `${state}.${expiresAt}`;
  const encoded = Buffer.from(payload).toString("base64url");
  const signature = createHmac("sha256", "test-session-secret").update(`login:${payload}`).digest("base64url");
  return `web_login_state=${encodeURIComponent(`${encoded}.${signature}`)}`;
}

async function callWeb(path: string, init?: RequestInit): Promise<Response> {
  const app = express();
  app.use(webRouter);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  const port = (server.address() as AddressInfo).port;
  try {
    return await fetch(`http://127.0.0.1:${port}${path}`, { redirect: "manual", ...init });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

describe("web login authentication", () => {
  afterEach(() => {
    mocks.authorized = true;
    mocks.updateUsername.mockReset();
  });

  it("accepts a fresh, signed Telegram Login response and creates a secure session", async () => {
    const data = {
      id: "42",
      first_name: "Ada",
      username: "ada",
      auth_date: String(Math.floor(Date.now() / 1000)),
    };
    const state = "a".repeat(32);
    const params = new URLSearchParams({ ...data, state, hash: telegramHash(data) });
    const response = await callWeb(`/web/auth/telegram?${params.toString()}`, {
      headers: { Cookie: loginStateCookie(state, Math.floor(Date.now() / 1000) + 600) },
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/?auth=ok");
    expect(response.headers.get("set-cookie")).toContain("web_session=");
    expect(mocks.updateUsername).toHaveBeenCalledWith("42", "ada");
  });

  it("rejects expired Telegram Login payloads even with a matching browser state", async () => {
    const expired = {
      id: "42",
      first_name: "Ada",
      auth_date: String(Math.floor(Date.now() / 1000) - 90_000),
    };
    const state = "b".repeat(32);
    const params = new URLSearchParams({ ...expired, state, hash: telegramHash(expired) });
    const response = await callWeb(`/web/auth/telegram?${params.toString()}`, {
      headers: { Cookie: loginStateCookie(state, Math.floor(Date.now() / 1000) + 600) },
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/?auth_error=invalid");
    expect(response.headers.get("set-cookie")).toContain("web_login_state=");
  });

  it("rejects a signed Telegram payload that was not initiated by this browser", async () => {
    const data = {
      id: "42",
      first_name: "Ada",
      auth_date: String(Math.floor(Date.now() / 1000)),
    };
    const params = new URLSearchParams({ ...data, state: "c".repeat(32), hash: telegramHash(data) });
    const response = await callWeb(`/web/auth/telegram?${params.toString()}`);

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/?auth_error=invalid");
    expect(mocks.updateUsername).not.toHaveBeenCalled();
  });

  it("revokes an existing web session as soon as its Telegram user is removed", async () => {
    mocks.authorized = false;
    const response = await callWeb("/web/me", {
      headers: {
        Cookie: sessionCookie("42", Math.floor(Date.now() / 1000) + 3600),
      },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Tu usuario ya no está autorizado." });
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});

describe("web call serialization", () => {
  const saldoLog = (overrides: Partial<CallLog> = {}): CallLog => ({
    id: 1,
    telegramUserId: "42",
    chatId: "42",
    lineNumber: "+525500000000",
    extension: null,
    includeToken: true,
    callType: "saldo",
    cardLast4: "1234",
    cardExpiry: null,
    cardCvv: null,
    cardNip: null,
    birthDate: null,
    age: null,
    postalCode: null,
    cardPhone: null,
    newClave: null,
    questionState: null,
    callToken: "test",
    webRequestId: null,
    callSid: "CA123",
    status: "completed",
    recordingUrl: "https://api.twilio.com/recording.mp3",
    recordingDurationSec: null,
    detectionPath: null,
    transcription: null,
    errorMessage: null,
    saldoRefunded: false,
    createdAt: new Date("2026-08-25T20:00:00.000Z"),
    ...overrides,
  });

  it("keeps a completed saldo call terminal when the balance was not recognized", () => {
    const call = webTestHelpers.serializeCall(saldoLog());

    expect(call.status).toBe("completed");
    expect(call.failReason).toBe("balance_not_recognized");
    expect(call.recordingAvailable).toBe(true);
  });

  it("returns the sanitized balance only when the IVR recognition produced one", () => {
    const call = webTestHelpers.serializeCall(saldoLog({
      questionState: {
        phase: "done",
        prefixStep: 0,
        attempts: {},
        qcount: 0,
        succeeded: true,
        balanceText: "Tu saldo es de mil pesos.",
      } as CallLog["questionState"],
    }));

    expect(call.status).toBe("completed");
    expect(call.failReason).toBeNull();
    expect(call.result).toContain("mil pesos");
  });

  it("preserves terminal failure statuses instead of treating them as in progress", () => {
    const call = webTestHelpers.serializeCall(saldoLog({ status: "failed" }));

    expect(call.status).toBe("failed");
  });
});