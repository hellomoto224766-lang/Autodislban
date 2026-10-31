import { pgTable, text, timestamp, doublePrecision, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Usuarios de Telegram autorizados a usar el bot.
 * Diseñada para crecer: se pueden agregar/quitar usuarios en cualquier momento.
 */
/**
 * Tabla exclusiva de esta instalación independiente.
 *
 * Se usa un nombre físico distinto en vez de reutilizar `authorized_users`
 * para que usuarios, administradores, créditos y claves personales nunca se
 * mezclen con los datos del bot original, aunque compartan el mismo servidor
 * PostgreSQL.
 */
export const authorizedUsersTable = pgTable("independent_authorized_users", {
  telegramUserId: text("telegram_user_id").primaryKey(),
  telegramUsername: text("telegram_username"),
  label: text("label"),
  addedBy: text("added_by"),
  isAdmin: boolean("is_admin").notNull().default(false),
  credits: doublePrecision("credits").notNull().default(0),
  /** Clave de acceso personal de 6 dígitos (cifrada). Si está configurada
   *  se usa en lugar de la clave fija global al lanzar llamadas /clave. */
  defaultClave: text("default_clave"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertAuthorizedUserSchema = createInsertSchema(
  authorizedUsersTable,
).omit({ createdAt: true });
export type InsertAuthorizedUser = z.infer<typeof insertAuthorizedUserSchema>;
export type AuthorizedUser = typeof authorizedUsersTable.$inferSelect;
