import { beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => ({
  selectRows: [] as Array<Record<string, unknown>>,
  updateRows: [] as Array<Record<string, unknown>>,
  deleteRows: [] as Array<Record<string, unknown>>,
  insertedValues: [] as Array<Record<string, unknown>>,
}));

vi.mock("@workspace/db", () => ({
  authorizedUsersTable: {
    telegramUserId: "telegram_user_id",
    telegramUsername: "telegram_username",
    isAdmin: "is_admin",
    credits: "credits",
    defaultClave: "default_clave",
  },
  callLogsTable: {
    id: "id",
    saldoRefunded: "saldo_refunded",
  },
  db: {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve(mockState.selectRows),
      }),
    }),
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        mockState.insertedValues.push(values);
        return {
          onConflictDoUpdate: () => Promise.resolve(),
          onConflictDoNothing: () => Promise.resolve(),
        };
      },
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: () => Promise.resolve(mockState.updateRows),
        }),
      }),
    }),
    delete: () => ({
      where: () => ({
        returning: () => Promise.resolve(mockState.deleteRows),
      }),
    }),
  },
}));

const {
  demoteAdmin,
  isAdmin,
  promoteAdmin,
  refreshAdminCache,
  removeAuthorizedUser,
  seedAdminUsers,
  seedAuthorizedUsers,
} = await import("./access");

beforeEach(async () => {
  mockState.selectRows = [];
  mockState.updateRows = [];
  mockState.deleteRows = [];
  mockState.insertedValues = [];
  await refreshAdminCache();
});

describe("persistent Telegram administrator roles", () => {
  it("keeps configured seed users authorized but normal", async () => {
    mockState.selectRows = [{ telegramUserId: "100" }];

    await seedAuthorizedUsers(["100"]);

    expect(mockState.insertedValues[0]).toMatchObject({
      telegramUserId: "100",
      isAdmin: false,
    });
    expect(isAdmin("100")).toBe(false);
  });

  it("seeds only the dedicated administrator list as administrators", async () => {
    mockState.selectRows = [{ telegramUserId: "101" }];

    await seedAdminUsers(["101"]);

    expect(mockState.insertedValues[0]).toMatchObject({
      telegramUserId: "101",
      isAdmin: true,
    });
    expect(isAdmin("101")).toBe(true);
  });

  it("applies promotions and removals to the live permission cache", async () => {
    mockState.updateRows = [{ telegramUserId: "200" }];

    await expect(promoteAdmin("200")).resolves.toBe(true);
    expect(isAdmin("200")).toBe(true);

    await expect(demoteAdmin("200")).resolves.toBe(true);
    expect(isAdmin("200")).toBe(false);
  });

  it("removes stale administrator access when an authorized user is deleted", async () => {
    mockState.updateRows = [{ telegramUserId: "300" }];
    await promoteAdmin("300");
    expect(isAdmin("300")).toBe(true);

    mockState.deleteRows = [{ id: "300" }];
    await expect(removeAuthorizedUser("300")).resolves.toBe(true);
    expect(isAdmin("300")).toBe(false);
  });
});