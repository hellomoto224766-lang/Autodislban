import {
  pgTable,
  serial,
  text,
  boolean,
  timestamp,
  doublePrecision,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Esquema preservado del bot original.
 *
 * Estas tablas se exportan para que las herramientas de esquema no intenten
 * renombrarlas, vaciarlas ni eliminarlas al publicar. El bot independiente no
 * importa ni consulta estos objetos.
 */
export const legacyAuthorizedUsersTable = pgTable("authorized_users", {
  telegramUserId: text("telegram_user_id").primaryKey(),
  telegramUsername: text("telegram_username"),
  label: text("label"),
  addedBy: text("added_by"),
  isAdmin: boolean("is_admin").notNull().default(false),
  credits: doublePrecision("credits").notNull().default(0),
  defaultClave: text("default_clave"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const legacyAppConfigTable = pgTable("app_config", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const legacyCallLogsTable = pgTable("call_logs", {
  id: serial("id").primaryKey(),
  telegramUserId: text("telegram_user_id").notNull(),
  chatId: text("chat_id").notNull(),
  lineNumber: text("line_number").notNull(),
  extension: text("extension"),
  includeToken: boolean("include_token").notNull().default(false),
  callType: text("call_type").notNull().default("balance"),
  cardLast4: text("card_last4"),
  cardExpiry: text("card_expiry"),
  cardCvv: text("card_cvv"),
  cardNip: text("card_nip"),
  birthDate: text("birth_date"),
  age: text("age"),
  postalCode: text("postal_code"),
  cardPhone: text("card_phone"),
  newClave: text("new_clave"),
  questionState: jsonb("question_state").$type<{
    phase: string;
    prefixStep: number;
    attempts: Record<string, number>;
    qcount: number;
    succeeded: boolean;
  }>(),
  callToken: text("call_token").notNull(),
  webRequestId: text("web_request_id"),
  callSid: text("call_sid"),
  status: text("status").notNull().default("initiated"),
  recordingUrl: text("recording_url"),
  recordingDurationSec: text("recording_duration_sec"),
  detectionPath:
    jsonb("detection_path").$type<Record<string, "detected" | "fallback">>(),
  transcription: text("transcription"),
  errorMessage: text("error_message"),
  saldoRefunded: boolean("saldo_refunded").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("call_logs_web_request_unique").on(
    table.telegramUserId,
    table.webRequestId,
  ),
]);