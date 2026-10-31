import { describe, expect, it, vi } from "vitest";
import express from "express";
import type { TelegramStartupOptions } from "./startup";
import { startTelegram, telegramFailure, telegramWebhookReady } from "./startup";

function setup(production: boolean) {
  const bot = {
    botInfo: undefined as any,
    telegram: {
      getMe: vi.fn().mockResolvedValue({ id: 1, is_bot: true, first_name: "Test", username: "test" }),
      getWebhookInfo: vi.fn().mockResolvedValue({ url: "" }),
      setWebhook: vi.fn().mockResolvedValue(true),
      setMyCommands: vi.fn().mockResolvedValue(true),
      deleteMyCommands: vi.fn().mockResolvedValue(true),
    },
    launch: vi.fn().mockResolvedValue(undefined),
  };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const sleep = vi.fn().mockResolvedValue(undefined);
  const probe = vi.fn().mockResolvedValue(undefined);
  const options = {
    bot, log, sleep, probe, production,
    webhookBaseUrl: "https://stable.replit.app",
    seed: vi.fn().mockResolvedValue(undefined),
    adminIds: vi.fn().mockResolvedValue(["42"]),
  } as unknown as TelegramStartupOptions;
  return { bot, log, sleep, probe, options };
}

describe("Telegram startup", () => {
  it("retries an initial getMe timeout, then registers without overlapping attempts", async () => {
    const { bot, log, sleep, probe, options } = setup(true);
    bot.telegram.getMe.mockRejectedValueOnce(Object.assign(new Error("token-bearing URL"), { code: "ETIMEDOUT" }));
    await startTelegram(options);
    expect(bot.telegram.getMe).toHaveBeenCalledTimes(2);
    expect(bot.botInfo?.username).toBe("test");
    expect(bot.telegram.setWebhook).toHaveBeenCalledOnce();
    expect(bot.telegram.setWebhook).toHaveBeenCalledWith("https://stable.replit.app/api/telegram/webhook");
    expect(bot.telegram.setMyCommands).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledWith(1000);
    expect(probe).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain("token-bearing URL");
  });

  it("retries failed webhook and command registration with capped backoff", async () => {
    const { bot, sleep, options } = setup(true);
    bot.telegram.setWebhook.mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    bot.telegram.setMyCommands.mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    await startTelegram(options);
    expect(bot.telegram.setWebhook).toHaveBeenCalledTimes(3);
    expect(bot.telegram.setMyCommands).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000]);
    expect(bot.telegram.deleteMyCommands).toHaveBeenCalledOnce();
    expect(bot.launch).not.toHaveBeenCalled();
  });

  it("never deletes or replaces an existing production webhook in development", async () => {
    const { bot, options } = setup(false);
    bot.telegram.getWebhookInfo.mockResolvedValue({ url: "https://stable.replit.app/api/telegram/webhook" });
    await startTelegram(options);
    expect(bot.telegram.setWebhook).not.toHaveBeenCalled();
    expect(bot.telegram.setMyCommands).not.toHaveBeenCalled();
    expect(bot.launch).not.toHaveBeenCalled();
  });

  it("does not launch polling when webhook lookup fails, even temporarily", async () => {
    const { bot, sleep, options } = setup(false);
    bot.telegram.getWebhookInfo
      .mockRejectedValueOnce(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }))
      .mockResolvedValueOnce({ url: "https://stable.replit.app/api/telegram/webhook" });
    await startTelegram(options);
    expect(sleep).toHaveBeenCalledWith(1000);
    expect(bot.launch).not.toHaveBeenCalled();
  });

  it("caps retry delays and never includes Telegram's token URL in errors", () => {
    expect(telegramFailure(Object.assign(new Error("https://api.telegram.org/bot123:secret/getMe"), { code: "ETIMEDOUT" })))
      .toEqual({ code: "ETIMEDOUT" });
  });

  it("redelivers updates during getMe outage and accepts them after recovery", async () => {
    const { bot, options } = setup(true);
    const app = express();
    app.post("/api/telegram/webhook", telegramWebhookReady(bot), (_req, res) => res.sendStatus(200));
    const server = app.listen(0);
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Test server did not listen");
      const url = `http://127.0.0.1:${address.port}/api/telegram/webhook`;
      expect((await fetch(url, { method: "POST" })).status).toBe(503);
      expect(bot.telegram.getMe).not.toHaveBeenCalled();
      await startTelegram(options);
      expect((await fetch(url, { method: "POST" })).status).toBe(200);
    } finally {
      server.close();
    }
  });

  it("caps retry delays at one minute", async () => {
    const { bot, options } = setup(true);
    bot.telegram.getMe.mockRejectedValue(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    const delays: number[] = [];
    options.sleep = async (ms) => {
      delays.push(ms);
      if (delays.length === 9) throw new Error("stop retries");
    };
    await expect(startTelegram(options)).rejects.toThrow("stop retries");
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  });
});