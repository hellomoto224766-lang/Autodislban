import app from "./app";
import { logger } from "./lib/logger";
import { bot, sendMessageQueued, stopCallProgress } from "./telegram/bot";
import { startTelegram } from "./telegram/startup";
import { listAdminUsers, seedAdminUsers, seedAuthorizedUsers } from "./services/access";
import { config } from "./lib/config";
import { db, callLogsTable } from "@workspace/db";
import { eq, lt, and } from "drizzle-orm";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Iniciar limpieza de llamadas atascadas inmediatamente
void cleanupStaleCalls();
setInterval(() => void cleanupStaleCalls(), 10 * 60 * 1000);

const server = app.listen(port, async (err?: Error) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }
  
  logger.info({ port }, "Server listening");
  
  // Esperar a que el servidor esté realmente listo antes de iniciar Telegram
  try {
    await startTelegramBot();
    logger.info("Telegram bot started successfully");
  } catch (error) {
    logger.error({ error }, "Failed to start Telegram bot");
    // No salir del proceso inmediatamente para permitir logs de error
  }
});

async function startTelegramBot(): Promise<void> {
  const production = process.env["NODE_ENV"] === "production";
  const domain = process.env["REPLIT_DOMAINS"]?.split(",")[0]?.trim();
  const webhookBaseUrl = process.env["PUBLIC_BASE_URL"]?.replace(/\/$/, "") ??
    (domain ? `https://${domain}` : undefined);
    
  return startTelegram({
    bot,
    log: logger,
    production,
    webhookBaseUrl,
    seed: async () => {
      await seedAuthorizedUsers(config.telegram.allowedUserIdsSeed);
      await seedAdminUsers(config.telegram.adminUserIdsSeed);
    },
    adminIds: async () => (await listAdminUsers()).map((admin) => admin.telegramUserId),
  });
}

/**
 * Limpia llamadas atascadas en "initiated" más de 30 minutos.
 */
async function cleanupStaleCalls(): Promise<void> {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000);
  try {
    const result = await db
      .update(callLogsTable)
      .set({ status: "failed" })
      .where(
        and(
          eq(callLogsTable.status, "initiated"),
          lt(callLogsTable.createdAt, cutoff),
        ),
      )
      .returning({
        id:       callLogsTable.id,
        chatId:   callLogsTable.chatId,
        callSid:  callLogsTable.callSid,
        cardLast4: callLogsTable.cardLast4,
        callType: callLogsTable.callType,
      });
      
    if (result.length === 0) return;

    logger.warn({ ids: result.map((r) => r.id) }, "cleaned up stale initiated calls");

    for (const row of result) {
      if (row.callSid) {
        stopCallProgress(row.callSid);
      }
    }

    const byChatId = new Map<string, typeof result>();
    for (const row of result) {
      if (!row.chatId) continue;
      const list = byChatId.get(row.chatId) ?? [];
      list.push(row);
      byChatId.set(row.chatId, list);
    }

    for (const [chatId, rows] of byChatId) {
      const lines = rows.map((r) => {
        const tipo = r.callType === "clave" ? "🔐 clave" : "💰 saldo";
        return r.cardLast4 ? `${tipo} ****${r.cardLast4}` : tipo;
      });
      const msg =
        `⚠️ ${lines.length === 1 ? "Una llamada se atoró" : `${lines.length} llamadas se atoraron`} y se cerraron automáticamente:\n` +
        lines.map((l) => `• ${l}`).join("\n") +
        "\n\nPodés intentar de nuevo cuando quieras.";
      try {
        void sendMessageQueued(chatId, msg);
      } catch (err) {
        logger.warn({ err, chatId }, "failed to notify user of stale call cleanup");
      }
    }
  } catch (err) {
    logger.warn({ err }, "stale call cleanup failed (non-fatal)");
  }
}

process.once("SIGTERM", () => {
  logger.info("SIGTERM received");
  bot.stop("SIGTERM");
  server.close(() => {
    logger.info("HTTP server closed");
    process.exit(0);
  });
});

process.once("SIGINT", () => {
  logger.info("SIGINT received");
  bot.stop("SIGINT");
  server.close(() => {
    logger.info("HTTP server closed");
    process.exit(0);
  });
});