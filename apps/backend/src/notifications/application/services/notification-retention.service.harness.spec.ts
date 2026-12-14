import { Logger } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import { onTestFinished, vi } from "vitest";

import {
  createSecondaryDatabase,
  eq,
  inArray,
  notificationDeliveries,
  notifications,
  SHARED_POOL_SIZE,
  sql,
} from "@repo/database";

import { AppError, failure } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";
import {
  NOTIFICATION_RETENTION_LOCK_KEY,
  NotificationRepository,
} from "../../core/repositories/notification.repository";
import {
  READ_RETENTION_DAYS,
  RETENTION_CRON,
  RETENTION_DAYS,
  NotificationRetentionService,
} from "./notification-retention.service";

const DAY = 24 * 60 * 60_000;
const RETENTION_LOCK = sql`hashtext(${NOTIFICATION_RETENTION_LOCK_KEY})`;

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("NotificationRetentionService", () => {
  const testApp = TestHarness.App;
  let service: NotificationRetentionService;
  let repository: NotificationRepository;
  let recipientId: string;
  let logSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    service = testApp.module.get(NotificationRetentionService);
    repository = testApp.module.get(NotificationRepository);
    recipientId = await testApp.createTestUser({ email: "recipient@example.com" });
    logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => {
      /* no-op */
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

  /** One notification that arrived `ageDays` ago, read the same day or never, with one email owed. */
  async function seed(recipient: string, ageDays: number, read: boolean) {
    const createdAt = daysAgo(ageDays);
    const [notification] = await testApp.database
      .insert(notifications)
      .values({
        recipientId: recipient,
        type: "experiment_join_request_received",
        params: { experimentName: `${ageDays} days ${read ? "read" : "unread"}` },
        createdAt,
        readAt: read ? createdAt : null,
      })
      .returning();

    const [delivery] = await testApp.database
      .insert(notificationDeliveries)
      .values({ notificationId: notification.id, channel: "email" })
      .returning();

    return { notificationId: notification.id, deliveryId: delivery.id };
  }

  const remainingNotifications = async () =>
    (await testApp.database.select({ id: notifications.id }).from(notifications))
      .map((row) => row.id)
      .sort();

  const remainingDeliveries = async () =>
    (await testApp.database.select({ id: notificationDeliveries.id }).from(notificationDeliveries))
      .map((row) => row.id)
      .sort();

  const periods = (batchSize: number) => ({
    readAfterDays: READ_RETENTION_DAYS,
    allAfterDays: RETENTION_DAYS,
    batchSize,
  });

  /** Whether a session other than the task's can take the lock, released again at once. */
  async function lockIsFree(): Promise<boolean> {
    const other = createSecondaryDatabase();
    try {
      const [row] = await other.database.execute<{ locked: boolean }>(
        sql`SELECT pg_try_advisory_lock(${RETENTION_LOCK}) AS locked`,
      );
      if (row.locked) {
        await other.database.execute(sql`SELECT pg_advisory_unlock(${RETENTION_LOCK})`);
      }
      return row.locked;
    } finally {
      await other.close();
    }
  }

  it("removes read rows past 90 days and unread rows past a year, with their deliveries, for every recipient", async () => {
    const otherRecipientId = await testApp.createTestUser({ email: "other@example.com" });
    const kept: Awaited<ReturnType<typeof seed>>[] = [];
    const removed: Awaited<ReturnType<typeof seed>>[] = [];

    for (const recipient of [recipientId, otherRecipientId]) {
      kept.push(await seed(recipient, 89, true));
      removed.push(await seed(recipient, 91, true));
      kept.push(await seed(recipient, 364, false));
      removed.push(await seed(recipient, 366, false));
    }

    await service.run();

    expect(await remainingNotifications()).toEqual(kept.map((row) => row.notificationId).sort());
    expect(await remainingDeliveries()).toEqual(kept.map((row) => row.deliveryId).sort());
    const gone = await testApp.database
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        inArray(
          notifications.id,
          removed.map((row) => row.notificationId),
        ),
      );
    expect(gone).toEqual([]);
  });

  it("deletes in batches until a batch comes back short", async () => {
    for (let i = 0; i < 5; i++) {
      await seed(recipientId, 91, true);
    }

    await service.run(periods(2));

    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ deleted: 5, batches: 3 }));
    expect(await remainingNotifications()).toEqual([]);
    expect(await remainingDeliveries()).toEqual([]);
  });

  it("runs one empty batch when nothing has expired", async () => {
    const { notificationId } = await seed(recipientId, 89, true);

    await service.run();

    expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ deleted: 0, batches: 1 }));
    expect(await remainingNotifications()).toEqual([notificationId]);
  });

  it("skips the run while another session holds the lock", async () => {
    const { notificationId } = await seed(recipientId, 91, true);
    const holder = createSecondaryDatabase();

    try {
      const [held] = await holder.database.execute<{ locked: boolean }>(
        sql`SELECT pg_try_advisory_lock(${RETENTION_LOCK}) AS locked`,
      );
      expect(held.locked).toBe(true);

      await service.run();

      expect(logSpy).toHaveBeenCalledWith(
        expect.objectContaining({ msg: expect.stringContaining("another task") as unknown }),
      );
      expect(await remainingNotifications()).toEqual([notificationId]);

      await holder.database.execute(sql`SELECT pg_advisory_unlock(${RETENTION_LOCK})`);
    } finally {
      await holder.close();
    }

    await service.run();

    expect(await remainingNotifications()).toEqual([]);
  });

  it("releases the lock when the pool has several connections open", async () => {
    // The driver hands statements to its idle connections in turn, so once several are open
    // a run's statements land on different sessions.
    await Promise.all(
      Array.from({ length: 10 }, () => testApp.database.execute(sql`SELECT pg_sleep(0.05)`)),
    );
    await seed(recipientId, 91, true);
    const { notificationId } = await seed(recipientId, 10, true);

    await service.run();

    expect(await remainingNotifications()).toEqual([notificationId]);
    expect(await lockIsFree()).toBe(true);

    await testApp.database
      .update(notifications)
      .set({ createdAt: daysAgo(91) })
      .where(eq(notifications.id, notificationId));

    await service.run();

    expect(await remainingNotifications()).toEqual([]);
    expect(await lockIsFree()).toBe(true);
  });

  it("survives losing a batch connection and keeps competing deletes serialized", async () => {
    const schedule = testApp.module.get(SchedulerRegistry).getCronJob(RETENTION_CRON);
    if (schedule.isActive) {
      await schedule.stop();
      onTestFinished(() => schedule.start());
    }

    await seed(recipientId, 91, true);
    await seed(recipientId, 91, true);

    const analytics = testApp.module.get<AnalyticsPort>(ANALYTICS_PORT);
    const reportError = vi.spyOn(analytics, "reportError").mockImplementation(() => undefined);
    const primary = createSecondaryDatabase(SHARED_POOL_SIZE);
    const primaryRepository = new NotificationRepository(primary.database);
    const primaryService = new NotificationRetentionService(primaryRepository, analytics);
    const firstBatch = deferred();
    const nextBatch = deferred();
    const batchRepository = new NotificationRepository(primary.database);
    vi.spyOn(primaryRepository, "deleteExpiredBatch").mockImplementationOnce(async (input) => {
      const batch = await batchRepository.deleteExpiredBatch(input);
      firstBatch.resolve();
      await nextBatch.promise;
      return batch;
    });

    const blocker = createSecondaryDatabase();
    const other = createSecondaryDatabase();
    const rival = new NotificationRetentionService(
      new NotificationRepository(other.database),
      analytics,
    );
    const releaseRow = deferred();
    const rowLocked = deferred<number>();
    let blockingTransaction: Promise<void> | undefined;
    let initialRun: Promise<void> | undefined;
    let rivalRun: Promise<void> | undefined;

    try {
      const sessions = await Promise.all(
        Array.from({ length: SHARED_POOL_SIZE }, () =>
          primary.database.execute<{ pid: number }>(
            sql`SELECT pg_backend_pid() AS pid, pg_sleep(0.05)`,
          ),
        ),
      );
      const primaryPids = sessions.map(([row]) => row.pid);
      expect(new Set(primaryPids).size).toBe(SHARED_POOL_SIZE);
      const [rivalSession] = await other.database.execute<{ pid: number }>(
        sql`SELECT pg_backend_pid() AS pid`,
      );
      initialRun = primaryService.run(periods(1));
      await firstBatch.promise;
      expect(await remainingNotifications()).toHaveLength(1);
      expect(await lockIsFree()).toBe(true);
      blockingTransaction = blocker.database.transaction(async (tx) => {
        await tx.select({ id: notifications.id }).from(notifications).for("update");
        const [row] = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
        rowLocked.resolve(row.pid);
        await releaseRow.promise;
      });
      const blockerPid = await Promise.race([
        rowLocked.promise,
        blockingTransaction.then(() => {
          throw new Error("Row-lock transaction ended before the batch started");
        }),
      ]);
      const waitForDelete = (pids: number[]) =>
        vi.waitFor(async () => {
          const [row] = await testApp.database.execute<{ pid: number }>(
            sql`SELECT pid FROM pg_stat_activity
                WHERE ${inArray(sql`pid`, pids)}
                  AND ${blockerPid} = ANY(pg_blocking_pids(pid))`,
          );
          expect(row).toBeDefined();
          return row.pid;
        });

      nextBatch.resolve();
      const deletingPid = await waitForDelete(primaryPids);
      rivalRun = rival.run(periods(1));
      await vi.waitFor(() =>
        expect(logSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            msg: "Notification retention skipped: another task is running it",
          }),
        ),
      );
      await rivalRun;

      const locks = await testApp.database.execute(
        sql`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid = ${deletingPid}`,
      );
      expect(locks).toHaveLength(1);

      const [row] = await testApp.database.execute<{ terminated: boolean }>(
        sql`SELECT pg_terminate_backend(${deletingPid}, 5000) AS terminated`,
      );
      expect(row.terminated).toBe(true);
      await expect(initialRun).resolves.toBeUndefined();
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.any(AppError),
        expect.objectContaining({ stage: "delete" }),
      );
      expect(await remainingNotifications()).toHaveLength(1);
      expect(await lockIsFree()).toBe(true);

      rivalRun = rival.run(periods(1));
      await waitForDelete([rivalSession.pid]);
      expect(await lockIsFree()).toBe(false);
      releaseRow.resolve();
      await rivalRun;

      expect(await remainingNotifications()).toEqual([]);
      expect(await lockIsFree()).toBe(true);
    } finally {
      nextBatch.resolve();
      releaseRow.resolve();
      await Promise.allSettled([initialRun, blockingTransaction, rivalRun]);
      // The driver can still be waiting for the terminated connection's final ReadyForQuery.
      await Promise.all([
        primary.database.$client.end({ timeout: 1 }),
        blocker.close(),
        other.close(),
      ]);
    }
  });

  it("releases the lock after a run, so another task can take it and the next run deletes", async () => {
    await seed(recipientId, 91, true);
    const { notificationId } = await seed(recipientId, 10, true);

    await service.run();

    expect(await remainingNotifications()).toEqual([notificationId]);
    expect(await lockIsFree()).toBe(true);

    await testApp.database
      .update(notifications)
      .set({ createdAt: daysAgo(91) })
      .where(eq(notifications.id, notificationId));

    await service.run();

    expect(await remainingNotifications()).toEqual([]);
  });

  it("releases the lock when a batch fails, reports the delete, and the next run deletes", async () => {
    await seed(recipientId, 91, true);
    const reportError = vi
      .spyOn(testApp.module.get<AnalyticsPort>(ANALYTICS_PORT), "reportError")
      .mockImplementation(() => undefined);
    const batch = vi
      .spyOn(repository, "deleteExpiredBatch")
      .mockResolvedValueOnce(failure(AppError.repositoryError("connection reset")));

    await service.run();

    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(
      expect.any(AppError),
      expect.objectContaining({ stage: "delete" }),
    );
    expect(await lockIsFree()).toBe(true);

    batch.mockRestore();
    await service.run();

    expect(await remainingNotifications()).toEqual([]);
  });

  it("registers the daily schedule", () => {
    const registry = testApp.module.get(SchedulerRegistry);

    expect(registry.getCronJobs().has(RETENTION_CRON)).toBe(true);
  });
});
