import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it } from "vitest";

import type { DatabaseInstance } from "@repo/database";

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

function storage() {
  const tables: Record<string, Record<string, unknown>[]> = {
    oauthConsent: [
      { id: "consent-1", clientId: "app", userId: "user-1" },
      { id: "consent-2", clientId: "other-app", userId: "user-1" },
    ],
    verification: [{ id: "verification-1", identifier: "auth-state:1", value: "{}" }],
  };
  const adapter = withOAuthConsentStorage(
    memoryAdapter(tables)({ plugins: [consentModel] }),
    unusedDatabase,
  );
  return { adapter, tables };
}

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

    await expect(
      adapter.delete({ model: "oauthConsent", where: [{ field: "id", value: "consent-1" }] }),
    ).rejects.toThrow("The database handles only approvals by id.");
    expect(tables.oauthConsent).toHaveLength(2);
  });
});
