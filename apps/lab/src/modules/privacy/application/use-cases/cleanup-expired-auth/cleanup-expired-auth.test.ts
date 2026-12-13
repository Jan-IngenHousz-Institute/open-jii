import { expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { cleanupExpiredAuth } from "./cleanup-expired-auth.server.ts";

it("concurrent cleanups remove expired auth records once, including the expiry boundary", async () => {
  const store = await testDatabase();
  try {
    const now = new Date("2026-11-12T12:00:00Z");
    await store.db.insert(s.user).values({
      id: "retention-member",
      name: "Retention fixture",
      email: "retention@example.invalid",
    });
    for (const [id, expiresAt] of [
      ["expired", new Date(now.getTime() - 1)],
      ["boundary", now],
      ["current", new Date(now.getTime() + 1)],
    ] as const) {
      await store.db.insert(s.session).values({
        id,
        userId: "retention-member",
        token: id,
        expiresAt,
      });
      await store.db.insert(s.verification).values({
        id,
        identifier: id,
        value: "fixture-only",
        expiresAt,
      });
    }
    const results = await Promise.all([
      cleanupExpiredAuth(store.db, now),
      cleanupExpiredAuth(store.db, now),
    ]);
    expect(results.reduce((sum, r) => sum + r.sessions, 0)).toBe(2);
    expect(results.reduce((sum, r) => sum + r.verifications, 0)).toBe(2);
    expect(await cleanupExpiredAuth(store.db, now)).toEqual({
      sessions: 0,
      verifications: 0,
    });
    expect(await store.db.select({ id: s.session.id }).from(s.session)).toEqual([
      { id: "current" },
    ]);
    expect(await store.db.select({ id: s.verification.id }).from(s.verification)).toEqual([
      { id: "current" },
    ]);
    expect(await store.db.select().from(s.user)).toHaveLength(1);
  } finally {
    await store.dispose();
  }
});

it("times out a blocked cleanup, rolls back and permits the next run with unchanged pool settings", async () => {
  const store = await testDatabase(2);
  let release = () => {};
  let locked = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const acquired = new Promise<void>((resolve) => {
    locked = resolve;
  });
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  let holding: Promise<unknown> | undefined;
  let cleanup: Promise<unknown> | undefined;
  try {
    await store.db.insert(s.user).values({
      id: "blocked",
      name: "Fixture",
      email: "blocked@example.invalid",
    });
    await store.db.insert(s.session).values({
      id: "expired",
      userId: "blocked",
      token: "fixture-only",
      expiresAt: new Date(0),
    });
    await store.db.insert(s.verification).values({
      id: "expired",
      identifier: "fixture",
      value: "fixture-only",
      expiresAt: new Date(0),
    });
    const baseline =
      await store.client`select current_setting('statement_timeout') as statement, current_setting('lock_timeout') as lock`;
    holding = store.client.begin(async (tx) => {
      await tx`lock table verification in access exclusive mode`;
      locked();
      await gate;
    });
    await acquired;
    cleanup = cleanupExpiredAuth(store.db).then(
      () => ({ success: true }),
      (error: unknown) => ({ success: false, error }),
    );
    const result = await Promise.race([
      cleanup,
      new Promise((resolve) => {
        watchdog = setTimeout(() => resolve({ timedOut: true }), 8000);
      }),
    ]);
    expect(result).toMatchObject({
      success: false,
      error: { cause: { code: "55P03" } },
    });
    release();
    await holding;
    expect(
      await store.client`select current_setting('statement_timeout') as statement, current_setting('lock_timeout') as lock`,
    ).toEqual(baseline);
    expect(await cleanupExpiredAuth(store.db)).toEqual({
      sessions: 1,
      verifications: 1,
    });
  } finally {
    if (watchdog) clearTimeout(watchdog);
    release();
    await holding;
    await cleanup;
    await store.dispose();
  }
});

it("cancels a slow cleanup statement and rolls back its changes", async () => {
  const store = await testDatabase();
  try {
    await store.db
      .insert(s.user)
      .values({ id: "slow", name: "Fixture", email: "slow@example.invalid" });
    await store.db.insert(s.session).values({
      id: "slow-expired",
      userId: "slow",
      token: "fixture-only",
      expiresAt: new Date(0),
    });
    await store.inspect.unsafe(
      "CREATE FUNCTION slow_auth_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(31); RETURN OLD; END $$",
    );
    await store.inspect.unsafe(
      "CREATE TRIGGER slow_auth_delete BEFORE DELETE ON session FOR EACH ROW EXECUTE FUNCTION slow_auth_delete()",
    );
    await expect(cleanupExpiredAuth(store.db)).rejects.toMatchObject({
      cause: { code: "57014" },
    });
    await store.inspect.unsafe("DROP TRIGGER slow_auth_delete ON session");
    expect(await cleanupExpiredAuth(store.db)).toEqual({
      sessions: 1,
      verifications: 0,
    });
  } finally {
    await store.dispose();
  }
}, 40000);
