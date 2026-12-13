import { expect, it, vi } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import {
  startConfiguredTelemetryScheduler,
  syncConfiguredTelemetry,
} from "./telemetry-runtime.server.ts";

it("disabled telemetry refuses manual sync without creating an attempt or changing persisted telemetry", async () => {
  const store = await testDatabase();
  try {
    await expect(syncConfiguredTelemetry(store, { TELEMETRY_SOURCE: "disabled" })).rejects.toThrow(
      "Telemetry is not configured for this trial",
    );
    for (const table of [s.syncRuns, s.unregisteredDevices, s.telemetryDaily, s.events])
      expect(await store.db.select().from(table)).toHaveLength(0);
  } finally {
    await store.dispose();
  }
});

it("disabled mode starts no job or timer even with a configured sync interval", async () => {
  vi.useFakeTimers();
  try {
    const job = vi.fn(async () => {});
    const stop = startConfiguredTelemetryScheduler(
      { TELEMETRY_SOURCE: "disabled", SYNC_INTERVAL_MINUTES: "0.001" },
      job,
    );
    await vi.advanceTimersByTimeAsync(60000);
    expect(job).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    stop();
  } finally {
    vi.useRealTimers();
  }
});

it("enabled mode retains initial, periodic and close scheduler behavior", async () => {
  vi.useFakeTimers();
  try {
    const job = vi.fn(async () => {});
    const stop = startConfiguredTelemetryScheduler(
      { TELEMETRY_SOURCE: "databricks", SYNC_INTERVAL_MINUTES: "1" },
      job,
    );
    expect(job).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60000);
    expect(job).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(job).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
