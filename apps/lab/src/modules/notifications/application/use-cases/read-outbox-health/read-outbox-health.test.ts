import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { readOutboxHealth } from "./read-outbox-health.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  store = await testDatabase(2, true);
});
beforeEach(async () => {
  await store.db.delete(s.notificationOutbox);
});
afterAll(async () => {
  await store.dispose();
});

it("reports pending and leased work without exposing notification content or destinations", async () => {
  await store.db.insert(s.notificationOutbox).values([
    {
      channel: "slack",
      status: "pending",
      message: { event: "contact_linked", reference: "private-reference" },
      createdAt: new Date(Date.now() - 1200000),
      availableAt: new Date(Date.now() + 3600000),
    },
    {
      channel: "email",
      status: "sending",
      message: { event: "contact_linked", reference: "private-reference" },
      createdAt: new Date(Date.now() - 600000),
    },
    {
      channel: "slack",
      status: "sent",
      message: { event: "contact_linked", reference: "private-reference" },
      createdAt: new Date(0),
    },
    {
      channel: "slack",
      status: "failed",
      message: { event: "contact_linked", reference: "private-reference" },
      createdAt: new Date(0),
    },
  ]);
  const health = await readOutboxHealth(store.db);
  expect(Object.keys(health).sort()).toEqual([
    "oldestPendingSeconds",
    "pendingCount",
    "recentFailedCount",
  ]);
  expect(health.pendingCount).toBe(2);
  expect(health.oldestPendingSeconds).toBeGreaterThanOrEqual(1200);
  expect(health.oldestPendingSeconds).toBeLessThan(1210);
  expect(JSON.stringify(health)).not.toContain("private-reference");
  await store.db.delete(s.notificationOutbox);
  expect(await readOutboxHealth(store.db)).toEqual({
    pendingCount: 0,
    oldestPendingSeconds: 0,
    recentFailedCount: 0,
  });
});

it("publishes aggregate worker health once a minute and remains silent while disabled", async () => {
  const { setTimeout: wait } = await import("node:timers/promises");
  const { startNotificationWorker } = await import("../../services/notification-worker.server.ts");
  const { vi } = await import("vitest");
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const environment = {
    NOTIFICATIONS_EMAIL_ADAPTER: "disabled",
    BETTER_AUTH_URL: "https://equipment.example.invalid",
  };
  let stop = async () => {};
  try {
    const paused = startNotificationWorker(store, {
      ...environment,
      NOTIFICATIONS_DELIVERY: "disabled",
    });
    await vi.advanceTimersByTimeAsync(120000);
    await paused();
    expect(log).not.toHaveBeenCalled();
    stop = startNotificationWorker(store, environment);
    for (let i = 0; i < 100 && !log.mock.calls.length; i++) await wait(10);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(log.mock.calls[0][0]))).toEqual({
      event: "equipment.notifications.health",
      pendingCount: 0,
      oldestPendingSeconds: 0,
      recentFailedCount: 0,
    });
    await vi.advanceTimersByTimeAsync(15000);
    await wait(50);
    expect(log).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(45000);
    for (let i = 0; i < 100 && log.mock.calls.length < 2; i++) await wait(10);
    expect(log).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  } finally {
    await stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

it("reports exhausted deliveries separately instead of presenting abandonment as recovery", async () => {
  await store.db.insert(s.notificationOutbox).values([
    {
      channel: "slack",
      status: "failed",
      message: { event: "contact_linked", reference: "private-failure" },
      finishedAt: new Date(),
      attempts: 8,
    },
    {
      channel: "slack",
      status: "failed",
      message: { event: "contact_linked", reference: "private-failure" },
      finishedAt: new Date(Date.now() - 3600000),
      attempts: 8,
    },
  ]);
  expect(await readOutboxHealth(store.db)).toMatchObject({
    pendingCount: 0,
    recentFailedCount: 1,
  });
  await store.db.delete(s.notificationOutbox);
});
