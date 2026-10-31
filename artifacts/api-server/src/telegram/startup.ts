import { lookup } from "node:dns/promises";
import { connect } from "node:tls";
import type { NextFunction, Request, Response } from "express";
import type { Telegraf } from "telegraf";
import type { logger as appLogger } from "../lib/logger";

type Bot = Pick<Telegraf, "telegram" | "botInfo" | "launch">;
type Logger = Pick<typeof appLogger, "info" | "warn" | "error">;

const WEBHOOK_PATH = "/api/telegram/webhook";
const MAX_DELAY_MS = 60_000;

export function telegramWebhookReady(bot: Pick<Telegraf, "botInfo">) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (!bot.botInfo) {
      res.status(503).send("Telegram bot initializing");
      return;
    }
    next();
  };
}

/** Telegram errors may contain the bot token in their URL. Log only safe fields. */
export function telegramFailure(err: unknown): { code: string; status?: number } {
  const error = err as { code?: string; response?: { error_code?: number } } | null;
  return {
    code: typeof error?.code === "string" ? error.code : "TELEGRAM_API_ERROR",
    ...(typeof error?.response?.error_code === "number" ? { status: error.response.error_code } : {}),
  };
}

/** Probe the token-free host from the actual runtime, not from the dev container. */
async function diagnoseTelegramNetwork(log: Logger): Promise<void> {
  try {
    await lookup("api.telegram.org");
    log.info("Telegram network probe: DNS resolved");
  } catch (err) {
    log.warn({ failure: telegramFailure(err) }, "Telegram network probe: DNS failed");
    return;
  }

  await new Promise<void>((resolve) => {
    const socket = connect({ host: "api.telegram.org", port: 443, servername: "api.telegram.org" });
    const finish = (outcome: string, error?: unknown) => {
      log.info({ outcome, ...(error ? { failure: telegramFailure(error) } : {}) }, "Telegram network probe: TLS");
      socket.destroy();
      resolve();
    };
    socket.setTimeout(5_000);
    socket.once("secureConnect", () => finish("connected"));
    socket.once("timeout", () => finish("timeout"));
    socket.once("error", (err) => finish("error", err));
  });
}

export interface TelegramStartupOptions {
  bot: Bot;
  log: Logger;
  production: boolean;
  webhookBaseUrl?: string;
  seed: () => Promise<void>;
  adminIds: () => Promise<string[]>;
  sleep?: (ms: number) => Promise<void>;
  probe?: (log: Logger) => Promise<void>;
}

/**
 * One serial registration loop per server. A failed operation is retried with
 * capped exponential backoff; a failure never terminates the HTTP server.
 */
export async function startTelegram(options: TelegramStartupOptions): Promise<void> {
  const { bot, log, production } = options;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const probe = options.probe ?? diagnoseTelegramNetwork;
  let failures = 0;
  let probed = false;

  while (true) {
    try {
      await options.seed();

      if (production) {
        if (!options.webhookBaseUrl) {
          log.error("Production webhook base URL is missing; set PUBLIC_BASE_URL or REPLIT_DOMAINS");
          return;
        }
        // Set botInfo explicitly. Telegraf caches the first failed getMe from
        // handleUpdate forever; the webhook readiness gate prevents that call.
        bot.botInfo = await bot.telegram.getMe();
        const webhookUrl = `${options.webhookBaseUrl.replace(/\/$/, "")}${WEBHOOK_PATH}`;
        await bot.telegram.setWebhook(webhookUrl);
        log.info({ webhookUrl }, "Telegram webhook registered");
      } else {
        // launch() deletes the webhook. Never launch when the check failed.
        const info = await bot.telegram.getWebhookInfo();
        if (info.url) {
          log.info("Production Telegram webhook active; skipping dev polling");
          return;
        }
      }

      await bot.telegram.setMyCommands([
        { command: "menu", description: "Abrir el menú de colores 🌈" },
      ]);
      for (const adminId of await options.adminIds()) {
        try {
          await bot.telegram.deleteMyCommands({ scope: { type: "chat", chat_id: Number(adminId) } });
        } catch (err) {
          log.warn({ adminId, failure: telegramFailure(err) }, "Failed to clear legacy admin commands");
        }
      }
      log.info("Telegram bot commands registered");

      if (!production) {
        // Only reached after a verified empty webhook. No fallback on errors.
        void bot.launch()
          .then(() => log.info("Telegram bot stopped"))
          .catch((err) => log.error({ failure: telegramFailure(err) }, "Telegram bot launch failed"));
        log.info("Telegram bot launching (long polling)");
      }
      return;
    } catch (err) {
      failures++;
      const delayMs = Math.min(MAX_DELAY_MS, 1_000 * 2 ** Math.min(failures - 1, 6));
      log.warn({ failure: telegramFailure(err), delayMs, attempt: failures }, "Telegram startup failed; retrying");
      if (production && !probed && (err as { code?: string } | null)?.code) {
        probed = true;
        await probe(log).catch((probeError) =>
          log.warn({ failure: telegramFailure(probeError) }, "Telegram network probe failed"));
      }
      await sleep(delayMs);
    }
  }
}