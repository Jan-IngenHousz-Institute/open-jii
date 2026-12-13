import { expect, it, vi } from "vitest";

import { createDatabase } from "../../../../db/client.server.ts";
import { configuredDelivery } from "../../infrastructure/adapters/notification-delivery.server.ts";
import { startNotificationWorker } from "./notification-worker.server.ts";

vi.mock("../../infrastructure/adapters/notification-delivery.server.ts", () => ({
  configuredDelivery: vi.fn(() => {
    throw new Error("Delivery must not be configured");
  }),
}));

it("disabled delivery leaves restored queued rows untouched and creates no timer", async () => {
  const store = createDatabase("postgres://unused:unused@127.0.0.1:1/unused");
  const { client } = store;
  const untouched = new Proxy(store, {
    get() {
      throw new Error("Database must not be touched");
    },
  });
  const timer = vi.spyOn(globalThis, "setInterval");
  try {
    const stop = startNotificationWorker(untouched, {
      NOTIFICATIONS_DELIVERY: "disabled",
      NOTIFICATIONS_RETENTION_DAYS: "invalid-even-before-config",
    });
    await stop();
    expect(configuredDelivery).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
  } finally {
    timer.mockRestore();
    await client.end();
  }
});

it("resumes scheduled telemetry after a zero-cadence pause", async () => {
  const { startConfiguredTelemetryScheduler } =
    await import("../../../telemetry/application/services/telemetry-runtime.server.ts");
  const job = vi.fn(async () => {});
  vi.useFakeTimers();
  try {
    const paused = startConfiguredTelemetryScheduler(
      { TELEMETRY_SOURCE: "databricks", SYNC_INTERVAL_MINUTES: "0" },
      job,
    );
    await vi.advanceTimersByTimeAsync(180 * 60000);
    expect(job).not.toHaveBeenCalled();
    paused();
    const resumed = startConfiguredTelemetryScheduler(
      { TELEMETRY_SOURCE: "databricks", SYNC_INTERVAL_MINUTES: "180" },
      job,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(job).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(180 * 60000);
    expect(job).toHaveBeenCalledTimes(2);
    resumed();
  } finally {
    vi.useRealTimers();
  }
});
