import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Configuración simple key/value editable en runtime (ej: número fijo del IVR).
 */
/**
 * Configuración exclusiva del bot independiente. La tabla anterior se conserva
 * intacta para que el bot original mantenga su número IVR, NIP, clave y números
 * de salida.
 */
export const appConfigTable = pgTable("independent_app_config", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertAppConfigSchema = createInsertSchema(appConfigTable).omit({
  updatedAt: true,
});
export type InsertAppConfig = z.infer<typeof insertAppConfigSchema>;
export type AppConfig = typeof appConfigTable.$inferSelect;
