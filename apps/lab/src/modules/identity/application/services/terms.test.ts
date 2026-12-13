import { afterAll, expect, it, vi } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
afterAll(async () => {
  vi.doUnmock("../../../../../content/legal/terms.md?raw");
  vi.resetModules();
  await store?.dispose();
});

it("requires a new acceptance when the published frontmatter version changes", async () => {
  store = await testDatabase();
  await store.db.insert(s.user).values({
    id: "terms-member",
    name: "Member",
    email: "terms@example.invalid",
  });
  const first = {
    ...(await import("./terms.server.ts")),
    ...(await import("../../infrastructure/repositories/terms.repository.server.ts")),
  };
  const { TERMS_VERSION } = await import("../../core/models/terms-version.ts");
  await first.acceptTerms(store.db, "terms-member", TERMS_VERSION);
  await expect(first.hasAcceptedTerms(store.db, "terms-member")).resolves.toBe(true);
  vi.resetModules();
  vi.doMock("../../../../../content/legal/terms.md?raw", () => ({
    default: '---\nversion: "fixture-next-contract"\n---\nNew terms',
  }));
  const next = {
    ...(await import("./terms.server.ts")),
    ...(await import("../../infrastructure/repositories/terms.repository.server.ts")),
  };
  await expect(next.requireTerms(store.db, "terms-member")).rejects.toThrow(
    "Accept the current terms",
  );
  await expect(next.acceptTerms(store.db, "terms-member", TERMS_VERSION)).rejects.toThrow(
    "terms have changed",
  );
  await next.acceptTerms(store.db, "terms-member", "fixture-next-contract");
  await expect(next.hasAcceptedTerms(store.db, "terms-member")).resolves.toBe(true);
  const evidence = await store.db.select().from(s.termsAcceptances);
  expect(evidence.map((row) => row.version).sort()).toEqual(
    [TERMS_VERSION, "fixture-next-contract"].sort(),
  );
  expect(
    evidence.every((row) => row.userId === "terms-member" && row.acceptedAt instanceof Date),
  ).toBe(true);
});
