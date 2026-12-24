import { createSecondaryDatabase, sql } from "@repo/database";
import type { Transaction } from "@repo/database";

import { barrier } from "./barrier";
import { TestHarness } from "./test-harness";

/**
 * Runs `start` against what `hold` locked. Commits `hold` when `start` is done or, given
 * `waiting`, as soon as at least that many statements wait for a lock.
 */
export async function whileBlocked<T>(
  hold: (tx: Transaction) => Promise<unknown>,
  start: () => Promise<T>,
  waiting?: number,
): Promise<T> {
  const blocker = createSecondaryDatabase();
  const held = barrier();
  const release = barrier();
  const holding = blocker.database.transaction(async (tx) => {
    await hold(tx);
    held.release();
    await release.wait;
  });
  try {
    await held.wait;
    const started = start();
    await (waiting ? waitForLocks(waiting) : started);
    release.release();
    return await started;
  } finally {
    release.release();
    await holding;
    await blocker.close();
  }
}

/** At least that many, because an answer that an earlier test started can still be saving. */
export async function waitForLocks(expected: number): Promise<void> {
  await vi.waitFor(
    async () => {
      const [{ waiting }] = await TestHarness.App.database.execute<{ waiting: number }>(
        sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      expect(waiting).toBeGreaterThanOrEqual(expected);
    },
    { timeout: 5000, interval: 20 },
  );
}
