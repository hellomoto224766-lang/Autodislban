import {
  pgTable,
  serial,
  text,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Registro de cada llamada de prueba disparada al IVR.
 */
/**
 * Historial exclusivo del bot independiente. La tabla `call_logs` original no
 * se consulta ni modifica desde esta instalación.
 */
export const callLogsTable = pgTable("independent_call_logs", {
  id: serial("id").primaryKey(),
  telegramUserId: text("telegram_user_id").notNull(),
  chatId: text("chat_id").notNull(),
  lineNumber: text("line_number").notNull(),
  // Para el flujo de saldo: la extensión (en claro). Para el flujo de clave: el
  // número de tarjeta de 16 dígitos CIFRADO en reposo (ver lib/crypto). Nunca se
  // muestra: para enmascarar en Telegram/historial se usa `cardLast4`. Es
  // nullable porque en el flujo de clave se BORRA (null) apenas termina la
  // llamada, junto con el resto de los datos sensibles.
  extension: text("extension"),
  includeToken: boolean("include_token").notNull().default(false),
  // Tipo de flujo: "balance" (saldo, por defecto) o "clave" (generar la clave
  // de 6 dígitos con el cuestionario de verificación).
  callType: text("call_type").notNull().default("balance"),
  // Últimos 4 dígitos de la tarjeta (flujo de clave), en claro. Es lo único que
  // se muestra al usuario; permite enmascarar sin descifrar la tarjeta completa.
  cardLast4: text("card_last4"),
  // Datos que solo usa el flujo de clave (nulos en el flujo de saldo). Se
  // guardan CIFRADOS en reposo (AES-256-GCM, ver lib/crypto) y se borran apenas
  // termina la llamada (ya no hacen falta entre callbacks de Twilio).
  cardExpiry: text("card_expiry"), // MMAA (vencimiento de la tarjeta), cifrado
  cardCvv: text("card_cvv"), // 3 dígitos, cifrado
  cardNip: text("card_nip"), // NIP de la tarjeta (4 dígitos), cifrado
  birthDate: text("birth_date"), // MMDDAAAA (fecha de nacimiento), cifrado
  age: text("age"), // 2 dígitos, cifrado
  postalCode: text("postal_code"), // 5 dígitos, cifrado
  cardPhone: text("card_phone"), // teléfono registrado (10 dígitos), cifrado
  newClave: text("new_clave"), // nueva clave de 6 dígitos a programar, cifrado
  // Estado mutable del cuestionario de clave: en qué fase va la llamada, qué
  // paso del prefijo sigue, cuántas veces se preguntó cada tema y si ya se logró
  // generar la clave. Se lee y reescribe en cada callback de Twilio.
  questionState: jsonb("question_state").$type<{
    phase: string;
    prefixStep: number;
    attempts: Record<string, number>;
    qcount: number;
    succeeded: boolean;
  }>(),
  // Token efímero, no adivinable, que identifica la llamada en el callback
  // TwiML. Evita exponer la secuencia (con la clave de acceso) públicamente.
  callToken: text("call_token").notNull(),
  // Clave idempotente usada exclusivamente por el portal web. El índice compuesto
  // impide que una recarga/reintento del navegador dispare y cobre otra llamada.
  webRequestId: text("web_request_id"),
  callSid: text("call_sid"),
  status: text("status").notNull().default("initiated"),
  recordingUrl: text("recording_url"),
  recordingDurationSec: text("recording_duration_sec"),
  // Por cada paso que espera al IVR, registra si el reconocimiento detectó fin
  // de habla ("detected") o si se cayó al respaldo por timeout ("fallback").
  // Permite afinar los tiempos y medir si la detección aporta valor real.
  detectionPath:
    jsonb("detection_path").$type<Record<string, "detected" | "fallback">>(),
  transcription: text("transcription"),
  errorMessage: text("error_message"),
  // Marca durable para que un callback duplicado de Twilio no devuelva dos veces
  // el crédito de saldo reservado por un flujo combinado.
  saldoRefunded: boolean("saldo_refunded").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("independent_call_logs_web_request_unique").on(
    table.telegramUserId,
    table.webRequestId,
  ),
]);

export const insertCallLogSchema = createInsertSchema(callLogsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertCallLog = z.infer<typeof insertCallLogSchema>;
export type CallLog = typeof callLogsTable.$inferSelect;
