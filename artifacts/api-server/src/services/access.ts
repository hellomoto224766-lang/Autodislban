import { db, authorizedUsersTable, callLogsTable, type AuthorizedUser } from "@workspace/db";
import { and, eq, gte, sql } from "drizzle-orm";

const adminIds = new Set<string>();

/** Guarda/actualiza el @username de Telegram asociado a un usuario autorizado. */
export async function updateUserUsername(userId: string, username: string): Promise<void> {
  await db
    .update(authorizedUsersTable)
    .set({ telegramUsername: username })
    .where(eq(authorizedUsersTable.telegramUserId, userId));
}

/**
 * Busca un usuario por ID numérico ("123456789") o por @username ("@juan" o "juan").
 * Devuelve null si no existe.
 */
export async function findUserByUsernameOrId(query: string): Promise<AuthorizedUser | null> {
  if (/^\d+$/.test(query)) {
    const rows = await db
      .select()
      .from(authorizedUsersTable)
      .where(eq(authorizedUsersTable.telegramUserId, query))
      .limit(1);
    if (rows[0]) return rows[0];
  }
  const uname = query.replace(/^@/, "").toLowerCase();
  const rows = await db
    .select()
    .from(authorizedUsersTable)
    .where(sql`lower(${authorizedUsersTable.telegramUsername}) = ${uname}`)
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Siembra la whitelist inicial. Idempotente: no pisa usuarios existentes.
 */
export async function seedAuthorizedUsers(ids: string[]): Promise<void> {
  for (const id of ids) {
    await db
      .insert(authorizedUsersTable)
      .values({ telegramUserId: id, addedBy: "seed", label: "usuario", isAdmin: false })
      .onConflictDoUpdate({
        target: authorizedUsersTable.telegramUserId,
        set: { isAdmin: false },
      });
  }
}

export async function seedAdminUsers(ids: string[]): Promise<void> {
  for (const id of ids) {
    await db
      .insert(authorizedUsersTable)
      .values({ telegramUserId: id, addedBy: "admin-seed", label: "admin", isAdmin: true })
      .onConflictDoUpdate({
        target: authorizedUsersTable.telegramUserId,
        set: { isAdmin: true },
      });
  }
  await refreshAdminCache();
}

export async function refreshAdminCache(): Promise<void> {
  const users = await db
    .select({ telegramUserId: authorizedUsersTable.telegramUserId })
    .from(authorizedUsersTable)
    .where(eq(authorizedUsersTable.isAdmin, true));
  adminIds.clear();
  for (const user of users) adminIds.add(user.telegramUserId);
}

export function isAdmin(userId: string | number | undefined): boolean {
  return userId !== undefined && adminIds.has(String(userId));
}

export async function listAdminUsers(): Promise<AuthorizedUser[]> {
  return db
    .select()
    .from(authorizedUsersTable)
    .where(eq(authorizedUsersTable.isAdmin, true));
}

export async function promoteAdmin(userId: string): Promise<boolean> {
  const updated = await db
    .update(authorizedUsersTable)
    .set({ isAdmin: true })
    .where(eq(authorizedUsersTable.telegramUserId, userId))
    .returning({ telegramUserId: authorizedUsersTable.telegramUserId });
  if (!updated[0]) return false;
  adminIds.add(userId);
  return true;
}

export async function demoteAdmin(userId: string): Promise<boolean> {
  const updated = await db
    .update(authorizedUsersTable)
    .set({ isAdmin: false })
    .where(eq(authorizedUsersTable.telegramUserId, userId))
    .returning({ telegramUserId: authorizedUsersTable.telegramUserId });
  if (!updated[0]) return false;
  adminIds.delete(userId);
  return true;
}

export async function isAuthorized(userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: authorizedUsersTable.telegramUserId })
    .from(authorizedUsersTable)
    .where(eq(authorizedUsersTable.telegramUserId, userId))
    .limit(1);
  return rows.length > 0;
}

export async function addAuthorizedUser(
  userId: string,
  addedBy: string,
  label?: string,
): Promise<void> {
  await db
    .insert(authorizedUsersTable)
    .values({ telegramUserId: userId, addedBy, label: label ?? null })
    .onConflictDoNothing();
}

export async function removeAuthorizedUser(userId: string): Promise<boolean> {
  const removed = await db
    .delete(authorizedUsersTable)
    .where(eq(authorizedUsersTable.telegramUserId, userId))
    .returning({ id: authorizedUsersTable.telegramUserId });
  if (removed[0]) adminIds.delete(userId);
  return removed.length > 0;
}

export async function listAuthorizedUsers(): Promise<AuthorizedUser[]> {
  return db.select().from(authorizedUsersTable);
}

export async function getUserCredits(userId: string): Promise<number> {
  const rows = await db
    .select({ credits: authorizedUsersTable.credits })
    .from(authorizedUsersTable)
    .where(eq(authorizedUsersTable.telegramUserId, userId))
    .limit(1);
  return rows[0]?.credits ?? 0;
}

/**
 * Suma `amount` créditos al usuario. Devuelve el nuevo total.
 */
export async function addUserCredits(
  userId: string,
  amount: number,
): Promise<number> {
  const rows = await db
    .update(authorizedUsersTable)
    .set({ credits: sql`credits + ${amount}` })
    .where(eq(authorizedUsersTable.telegramUserId, userId))
    .returning({ credits: authorizedUsersTable.credits });
  if (!rows[0]) throw new Error(`Usuario ${userId} no encontrado`);
  return rows[0].credits;
}

/**
 * Descuenta `amount` créditos de forma atómica solo si el saldo es suficiente.
 * Devuelve true si pudo descontar, false si no hay suficientes créditos.
 */
export async function deductUserCredits(
  userId: string,
  amount: number,
): Promise<boolean> {
  const rows = await db
    .update(authorizedUsersTable)
    .set({ credits: sql`credits - ${amount}` })
    .where(
      and(
        eq(authorizedUsersTable.telegramUserId, userId),
        gte(authorizedUsersTable.credits, amount),
      ),
    )
    .returning({ credits: authorizedUsersTable.credits });
  return rows.length > 0;
}

/**
 * Reembolsa `amount` créditos (p. ej. cuando una llamada falla antes de conectar).
 */
export async function refundUserCredits(userId: string, amount: number): Promise<void> {
  await db
    .update(authorizedUsersTable)
    .set({ credits: sql`credits + ${amount}` })
    .where(eq(authorizedUsersTable.telegramUserId, userId));
}

/**
 * Devuelve un crédito de saldo como máximo una vez por llamada. La marca y el
 * abono viven en la misma transacción para que los callbacks repetidos de
 * Twilio no puedan acreditar dos veces la misma operación.
 */
export async function refundSaldoCreditOnce(
  callLogId: number,
  userId: string,
  amount: number,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const claimed = await tx
      .update(callLogsTable)
      .set({ saldoRefunded: true })
      .where(and(eq(callLogsTable.id, callLogId), eq(callLogsTable.saldoRefunded, false)))
      .returning({ id: callLogsTable.id });
    if (!claimed[0]) return false;
    const credited = await tx
      .update(authorizedUsersTable)
      .set({ credits: sql`credits + ${amount}` })
      .where(eq(authorizedUsersTable.telegramUserId, userId))
      .returning({ credits: authorizedUsersTable.credits });
    if (!credited[0]) throw new Error(`Usuario ${userId} no encontrado`);
    return true;
  });
}

/** Guarda la clave de acceso personal (ya cifrada) del usuario. */
export async function setUserDefaultClave(userId: string, encryptedClave: string): Promise<void> {
  await db
    .update(authorizedUsersTable)
    .set({ defaultClave: encryptedClave })
    .where(eq(authorizedUsersTable.telegramUserId, userId));
}

/** Devuelve la clave de acceso personal cifrada del usuario, o null si no tiene. */
export async function getUserDefaultClave(userId: string): Promise<string | null> {
  const rows = await db
    .select({ defaultClave: authorizedUsersTable.defaultClave })
    .from(authorizedUsersTable)
    .where(eq(authorizedUsersTable.telegramUserId, userId))
    .limit(1);
  return rows[0]?.defaultClave ?? null;
}
