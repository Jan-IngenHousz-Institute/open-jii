import { expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { cleanupRetentionMaintenance } from "./retention-maintenance.server.ts";

it("concurrent bounded technical cleanup removes only old expired rate buckets", async () => {
  const store = await testDatabase(5, true);
  try {
    const now = new Date("2026-11-13T00:00:00Z");
    await store.db.insert(s.authRateLimits).values([
      ...Array.from({ length: 601 }, (_, i) => ({
        key: `expired-${i}`,
        count: 1,
        expiresAt: new Date(now.getTime() - 86400001),
      })),
      {
        key: "recent-expiry",
        count: 2,
        expiresAt: new Date(now.getTime() - 1000),
      },
      { key: "live", count: 3, expiresAt: new Date(now.getTime() + 60000) },
    ]);
    const results = await Promise.all([
      cleanupRetentionMaintenance(store.db, now),
      cleanupRetentionMaintenance(store.db, now),
    ]);
    expect(results.every((r) => r.rateBuckets <= 500)).toBe(true);
    expect(results.reduce((n, r) => n + r.rateBuckets, 0)).toBe(601);
    expect((await store.db.select().from(s.authRateLimits)).map((r) => r.key).sort()).toEqual([
      "live",
      "recent-expiry",
    ]);
    expect(await cleanupRetentionMaintenance(store.db, now)).toEqual({
      rateBuckets: 0,
      dueReviews: 0,
      dueDeletions: 0,
      dueOverflow: false,
    });
  } finally {
    await store.dispose();
  }
});

it("bounds the domain-lock wait before any privacy work and restores pool settings", async () => {
  const { boundedPrivacyTransaction } = await import("./privacy-administrator.server.ts");
  const store = await testDatabase(2);
  let release = () => {},
    ready = () => {},
    entered = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const locked = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const holding = store.inspect.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(742013)`;
    ready();
    await gate;
  });
  try {
    await locked;
    const baseline = await store.client`select current_setting('lock_timeout') as timeout`;
    await expect(
      boundedPrivacyTransaction(store.db, async () => {
        entered = true;
      }),
    ).rejects.toMatchObject({ cause: { code: "55P03" } });
    expect(entered).toBe(false);
    expect(await store.client`select current_setting('lock_timeout') as timeout`).toEqual(baseline);
  } finally {
    release();
    await holding;
    await store.dispose();
  }
}, 10000);
