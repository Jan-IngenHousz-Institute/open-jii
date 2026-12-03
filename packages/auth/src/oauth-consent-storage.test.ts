import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it, vi } from "vitest";

import type { DatabaseInstance, SQL, Transaction } from "@repo/database";
import { db, oauthConsents, verifications } from "@repo/database";

import { withOAuthConsentStorage } from "./oauth-consent-storage.ts";

const consentModel = {
  id: "consents",
  schema: {
    oauthConsent: {
      fields: { clientId: { type: "string" }, userId: { type: "string" } },
    },
  },
} as const;

const unusedDatabase = {
  transaction: () => Promise.reject(new Error("The database handles only approvals by id.")),
} as unknown as DatabaseInstance;

function storage(database = unusedDatabase) {
  const tables: Record<string, Record<string, unknown>[]> = {
    oauthConsent: [
      { id: "consent-1", clientId: "app", userId: "user-1" },
      { id: "consent-2", clientId: "other-app", userId: "user-1" },
    ],
    verification: [{ id: "verification-1", identifier: "auth-state:1", value: "{}" }],
  };
  const adapter = withOAuthConsentStorage(
    memoryAdapter(tables)({ plugins: [consentModel] }),
    database,
  );
  return { adapter, tables };
}

type ConsentOwner = Pick<typeof oauthConsents.$inferSelect, "userId" | "clientId">;
type Verification = Pick<typeof verifications.$inferSelect, "id" | "value">;

const owner = { userId: "user-1", clientId: "app" };

function code(id: string, userId: string, clientId: string): Verification {
  return {
    id,
    value: JSON.stringify({ type: "authorization_code", userId, query: { client_id: clientId } }),
  };
}

function consentTransaction(removed: ConsentOwner[], candidates: Verification[] = []) {
  const findCodes = vi.fn<() => Promise<Verification[]>>().mockResolvedValue(candidates);
  const deleteCodes = vi.fn<(ids: unknown[]) => Promise<void>>().mockResolvedValue(undefined);
  const tx = {
    delete: (table: typeof oauthConsents | typeof verifications) => {
      if (table === oauthConsents) {
        return { where: () => ({ returning: () => Promise.resolve(removed) }) };
      }
      return {
        where: (condition: SQL) =>
          deleteCodes(db.delete(verifications).where(condition).toSQL().params),
      };
    },
    select: () => ({ from: () => ({ where: findCodes }) }),
  };
  const database = {
    transaction: (run: (transaction: Transaction) => Promise<void>) =>
      run(tx as unknown as Transaction),
  } as unknown as DatabaseInstance;

  return { ...storage(database), findCodes, deleteCodes };
}

const deleteApproval = { model: "oauthConsent", where: [{ field: "id", value: "consent-1" }] };

describe("withOAuthConsentStorage", () => {
  it("passes deletes of other records to the adapter", async () => {
    const { adapter, tables } = storage();
    await adapter.delete({
      model: "verification",
      where: [{ field: "id", value: "verification-1" }],
    });
    await adapter.delete({
      model: "oauthConsent",
      where: [{ field: "clientId", value: "other-app" }],
    });

    expect(tables.verification).toEqual([]);
    expect(tables.oauthConsent.map(({ id }) => id)).toEqual(["consent-1"]);
  });

  it("keeps every other adapter operation", async () => {
    const { adapter } = storage();
    await adapter.create({
      model: "oauthConsent",
      data: { clientId: "third-app", userId: "user-2" },
    });

    expect(
      await adapter.findMany({
        model: "oauthConsent",
        where: [{ field: "userId", value: "user-2" }],
      }),
    ).toEqual([expect.objectContaining({ clientId: "third-app", userId: "user-2" })]);
  });

  it("removes an approval by id in the database, not through the adapter", async () => {
    const { adapter, tables } = storage();

    await expect(adapter.delete(deleteApproval)).rejects.toThrow(
      "The database handles only approvals by id.",
    );
    expect(tables.oauthConsent).toHaveLength(2);
  });

  it.each([
    { reason: "the approval is missing", removed: [] },
    { reason: "the approval has no user", removed: [{ ...owner, userId: null }] },
  ])("leaves authorization codes alone when $reason", async ({ removed }) => {
    const { adapter, findCodes, deleteCodes } = consentTransaction(removed);

    await expect(adapter.delete(deleteApproval)).resolves.toBeUndefined();

    expect(findCodes).not.toHaveBeenCalled();
    expect(deleteCodes).not.toHaveBeenCalled();
  });

  it("deletes only codes for the removed approval's user and app", async () => {
    const { adapter, deleteCodes } = consentTransaction(
      [owner],
      [
        code("first", owner.userId, owner.clientId),
        code("other-app", owner.userId, "other-app"),
        code("other-user", "user-2", owner.clientId),
        { id: "other-verification", value: JSON.stringify({ type: "sign-in" }) },
        code("second", owner.userId, owner.clientId),
      ],
    );

    await adapter.delete(deleteApproval);

    expect(deleteCodes).toHaveBeenCalledExactlyOnceWith(["first", "second"]);
  });

  it("leaves other verifications in place when no code matches the removed approval", async () => {
    const { adapter, findCodes, deleteCodes } = consentTransaction(
      [owner],
      [code("other-user", "user-2", owner.clientId)],
    );

    await adapter.delete(deleteApproval);

    expect(findCodes).toHaveBeenCalledOnce();
    expect(deleteCodes).not.toHaveBeenCalled();
  });
});
