import { drizzle } from "drizzle-orm/postgres-js";

import type { createDatabase } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { TelemetrySource } from "../../../core/ports/telemetry-source.port.ts";
import { TelemetrySourceError } from "../../../infrastructure/adapters/fleet-tables.server.ts";
import { WarehouseReadinessError } from "../../../infrastructure/adapters/warehouse-readiness.server.ts";
import {
  createQueuedSyncRun,
  failInterruptedSyncRuns,
  readLastSuccessfulSyncRun,
  tryTelemetrySyncLock,
  updateSyncRun,
} from "../../../infrastructure/repositories/telemetry-sync.repository.server.ts";
import { applyTelemetryInTransaction } from "../reconcile-telemetry/reconcile-telemetry.server.ts";

type Store = ReturnType<typeof createDatabase>;
export async function runTelemetrySync(
  store: Store,
  source: TelemetrySource,
  options: { batteryLowV?: number; windowDays?: 2 | 90 } = {},
) {
  if (options.windowDays !== undefined && ![2, 90].includes(options.windowDays))
    throw new Error("Telemetry window must be 2 or 90 days");
  let runId: string | undefined;
  let owned: ReturnType<Store["createSyncClient"]> | undefined;
  let active = true;
  try {
    // Durable before BEGIN: loss of the owner session cannot erase its attempt.
    const [attempt] = await createQueuedSyncRun(store.db);
    runId = attempt.id;
    owned = store.createSyncClient();
    const syncDb = drizzle(owned, { schema: s });
    return await syncDb.transaction(async (tx) => {
      const lock = await tryTelemetrySyncLock(tx);
      if (lock[0].acquired !== true) {
        const [skipped] = await updateSyncRun(tx, attempt.id, {
          status: "skipped",
          finishedAt: new Date(),
          stats: { busy: 1 },
        });
        return skipped;
      }
      // Fresh queued callers may be waiting for a pool slot. Preserve them.
      await failInterruptedSyncRuns(tx);
      const [previous] = await readLastSuccessfulSyncRun(tx);
      const windowDays = options.windowDays ?? (previous ? 2 : 90);
      const batch = await source.read(windowDays);
      if (!active) throw new Error("The sync transaction was interrupted");
      // Apply stays on the connection owning the transaction lock. A disconnected
      // owner cannot fall through to an unfenced write on another pool slot.
      const stats = await applyTelemetryInTransaction(tx, batch, options);
      const [finished] = await updateSyncRun(tx, attempt.id, {
        status: "success",
        finishedAt: new Date(),
        stats: {
          ...stats,
          windowDays,
          ...(batch.sourceRefresh
            ? {
                ...(batch.sourceRefresh.cutoff
                  ? { sourceCutoff: Date.parse(batch.sourceRefresh.cutoff) }
                  : {}),
                sourceRefreshedAt: Date.parse(batch.sourceRefresh.refreshedAt),
                sourceStaleAfterMinutes: batch.sourceRefresh.staleAfterMinutes,
                ...(batch.sourceRefresh.sourceWatermark
                  ? {
                      sourceWatermark: Date.parse(batch.sourceRefresh.sourceWatermark),
                    }
                  : {}),
              }
            : {}),
        },
      });
      return finished;
    });
  } catch (error) {
    active = false;
    // postgres.js can resume a callback after begin() rejected on close. Never
    // let that callback reuse a replacement connection for unfenced writes.
    await owned?.end({ timeout: 0 }).catch(() => {});
    // Driver messages can contain credentials, SQL or personal payloads.
    const name = error instanceof Error ? error.name : "UnknownError";
    if (runId) {
      try {
        const [failed] = await updateSyncRun(store.db, runId, {
          status: "failed",
          finishedAt: new Date(),
          error:
            error instanceof TelemetrySourceError || error instanceof WarehouseReadinessError
              ? error.message
              : `Telemetry sync failed (${name}); verify source access and connectivity`,
          ...(error instanceof TelemetrySourceError && error.refresh
            ? {
                stats: {
                  sourceStale: error.code === "stale" ? 1 : 0,
                  sourceRefreshedAt: Date.parse(error.refresh.refreshed_at),
                  sourceStaleAfterMinutes:
                    error.staleMinutes ?? error.refresh.refresh_interval_minutes * 3,
                },
              }
            : {}),
        });
        return failed;
      } catch {
        /* The durable queued attempt remains visible if bookkeeping cannot reconnect. */
      }
    }
    return {
      id: runId ?? null,
      status: "failed",
      error:
        "Telemetry database connection failed; attempt bookkeeping may be incomplete and the next scheduled run will retry",
      stats: {},
    };
  } finally {
    active = false;
    await owned?.end({ timeout: 0 }).catch(() => {});
  }
}
