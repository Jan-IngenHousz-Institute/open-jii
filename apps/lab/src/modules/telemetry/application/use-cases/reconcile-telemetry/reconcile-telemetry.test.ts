import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { executeWorkflow } from "../../../../equipment/application/services/register-workflow.server.ts";
import { acceptObservedMembership } from "../../../../equipment/application/use-cases/accept-observed-kit/accept-observed-kit.server.ts";
import { bootstrapTypes } from "../../../../equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { readRegister } from "../../../../equipment/application/use-cases/read-register/read-register.server.ts";
import { readTimeline } from "../../../../equipment/application/use-cases/read-unit-timeline/read-unit-timeline.server.ts";
import type { TelemetryBatch, TelemetryObservation } from "../../../core/models/telemetry.ts";
import { TelemetrySourceError } from "../../../infrastructure/adapters/fleet-tables.server.ts";
import { runTelemetrySync } from "../run-telemetry-sync/run-telemetry-sync.server.ts";
import { applyTelemetry } from "./reconcile-telemetry.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const actor = { id: "telemetry-test", role: "admin" };
let counter = 100;
const time = (hour: number) => new Date(Date.UTC(2026, 9, 25, hour)).toISOString();
const batch = (observations: TelemetryObservation[]): TelemetryBatch => ({
  observations,
  daily: [],
});
async function register(typeKey = "ambyte") {
  const serialNumber = `20:6E:F1:00:00:${(++counter).toString(16).padStart(2, "0")}`;
  const result = await executeWorkflow(store.db, actor, {
    action: "register",
    assets: [{ typeKey, serialNumber }],
  });
  const [asset] = await store.db
    .select()
    .from(s.assets)
    .where(eq(s.assets.assetTag, result.tags[0]));
  return asset;
}
const row = (
  asset: typeof s.assets.$inferSelect,
  data: Partial<TelemetryObservation> = {},
): TelemetryObservation => ({
  kind: "ambyte",
  canonicalId: asset.serialNumber,
  catalog: "prod",
  observedAt: time(10),
  lastSeenAt: time(10),
  ...data,
});
const assetRow = async (id: string) =>
  (await store.db.select().from(s.assets).where(eq(s.assets.id, id)))[0];
const errors = (id: string) =>
  store.db
    .select()
    .from(s.errors)
    .where(and(eq(s.errors.assetId, id), isNull(s.errors.resolvedAt)));
beforeAll(async () => {
  store = await testDatabase(5, true);
  await bootstrapTypes(store.db);
  await store.db.insert(s.user).values({
    id: actor.id,
    name: "Telemetry operator",
    email: "telemetry@example.invalid",
    role: "admin",
  });
});
afterAll(async () => {
  await store?.dispose();
});

it("measurement activity and firmware progress independently; replay and sparse rows preserve state", async () => {
  const asset = await register();
  await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        firmware: "2.0",
        firmwareObservedAt: time(9),
        lastSeenAt: time(8),
      }),
    ]),
  );
  await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        catalog: "dev",
        observedAt: time(12),
        lastSeenAt: time(12),
        firmware: "1.0",
        firmwareObservedAt: time(7),
      }),
      row(asset, { observedAt: time(13), lastSeenAt: null }),
    ]),
  );
  const updated = await assetRow(asset.id);
  expect(updated.lastSeenAt?.toISOString()).toBe(time(12));
  expect(updated.fwVersion).toBe("2.0");
  expect(updated.status).toBe("available");
  expect(
    (await readTimeline(store.db, asset.assetTag)).filter((event) => event.kind === "fw_updated"),
  ).toHaveLength(1);
});
it("opens all heartbeat faults once, preserves missing signals and clears only explicit newer signals", async () => {
  const asset = await register();
  const fault = row(asset, {
    healthObservedAt: time(10),
    health: {
      inputPresent: false,
      batteryV: 3.2,
      sdIoLost: true,
      storageBlocked: true,
      publishRefused: 2,
      clockSuspect: true,
    },
  });
  const first = await applyTelemetry(store.db, batch([fault]));
  expect(first.openedErrors).toBe(6);
  expect((await applyTelemetry(store.db, batch([fault]))).openedErrors).toBe(0);
  await executeWorkflow(store.db, actor, {
    action: "reportError",
    tag: asset.assetTag,
    code: "power.no_input",
    message: "Manual inspection issue",
    severity: "warning",
  });
  await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        observedAt: time(11),
        healthObservedAt: time(11),
        health: { clockSuspect: null },
      }),
    ]),
  );
  expect(await errors(asset.id)).toHaveLength(7);
  const clear = await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        observedAt: time(12),
        healthObservedAt: time(12),
        health: {
          inputPresent: true,
          sdIoLost: false,
          storageBlocked: false,
          publishRefused: 0,
          clockSuspect: false,
        },
      }),
    ]),
  );
  expect(clear.resolvedErrors).toBe(6);
  expect(await errors(asset.id)).toMatchObject([{ source: "manual", resolvedAt: null }]);
  await applyTelemetry(store.db, batch([fault]));
  expect(await errors(asset.id)).toHaveLength(1);
});
it("tracks sparse health fields across catalogs using each field's original time", async () => {
  const asset = await register();
  await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        observedAt: time(10),
        healthObservedAt: time(8),
        health: { inputPresent: false, batteryV: 3.1 },
      }),
      row(asset, {
        catalog: "dev",
        observedAt: time(11),
        healthObservedAt: time(11),
        health: { clockSuspect: true },
      }),
      row(asset, {
        catalog: "dev",
        observedAt: time(12),
        healthObservedAt: time(9),
        health: { inputPresent: true },
      }),
    ]),
  );
  const updated = await assetRow(asset.id);
  expect(updated.telemetryHealth).toMatchObject({
    inputPresent: true,
    batteryV: 3.1,
    clockSuspect: true,
  });
  expect(updated.healthSignalTimes.inputPresent).toBe(time(9));
  expect((await errors(asset.id)).map((error) => error.code)).toEqual(["clock.suspect"]);
  await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        observedAt: time(13),
        healthObservedAt: time(7),
        health: { inputPresent: false, clockSuspect: false },
      }),
    ]),
  );
  expect((await assetRow(asset.id)).telemetryHealth.inputPresent).toBe(true);
  expect((await errors(asset.id)).map((error) => error.code)).toEqual(["clock.suspect"]);
});
it("quality signals open and explicitly resolve faults without changing manual lifecycle", async () => {
  const asset = await register("ambit");
  await executeWorkflow(store.db, actor, {
    action: "maintenance",
    tag: asset.assetTag,
    mode: "in",
    reason: "Calibration",
  });
  await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        kind: "ambit",
        qualityObservedAt: time(10),
        qualityFault: true,
      }),
    ]),
  );
  expect((await errors(asset.id))[0].code).toBe("ambit.quality_fault");
  await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        kind: "ambit",
        observedAt: time(11),
        qualityObservedAt: time(11),
        qualityFault: false,
      }),
    ]),
  );
  expect(await errors(asset.id)).toHaveLength(0);
  expect((await assetRow(asset.id)).status).toBe("maintenance");
});
it("records actual kit membership without silently reparenting and ignores stale attachment replay", async () => {
  const parent = await register();
  const child = await register("ambit");
  await applyTelemetry(
    store.db,
    batch([
      row(parent, {
        attachmentsObservedAt: time(10),
        attachedSensorIds: [child.serialNumber],
      }),
    ]),
  );
  expect((await assetRow(child.id)).parentAssetId).toBeNull();
  expect((await assetRow(child.id)).observedParentSerial).toBe(parent.serialNumber);
  await applyTelemetry(
    store.db,
    batch([
      row(parent, {
        observedAt: time(12),
        attachmentsObservedAt: time(8),
        attachedSensorIds: [],
      }),
    ]),
  );
  expect((await assetRow(parent.id)).observedAttachedSerials).toEqual([child.serialNumber]);
  expect(
    (await readRegister(store.db)).assets.find((unit) => unit.id === child.id)?.attention,
  ).toContain("Kit drift");
  await applyTelemetry(
    store.db,
    batch([
      row(parent, {
        observedAt: time(13),
        attachmentsObservedAt: time(13),
        attachedSensorIds: [],
      }),
    ]),
  );
  expect((await assetRow(child.id)).observedParentSerial).toBeNull();
});
it("accepting observed kits uses audited membership writes, checks stale views and rolls back unknown children", async () => {
  const parent = await register();
  const child = await register("ambit");
  await applyTelemetry(
    store.db,
    batch([
      row(parent, {
        attachedSensorIds: [child.serialNumber],
        attachmentsObservedAt: time(10),
      }),
    ]),
  );
  await expect(acceptObservedMembership(store.db, actor, parent.assetTag, time(9))).rejects.toThrow(
    "changed",
  );
  await acceptObservedMembership(store.db, actor, parent.assetTag, time(10));
  expect((await assetRow(child.id)).parentAssetId).toBe(parent.id);
  expect((await readTimeline(store.db, child.assetTag))[0].kind).toBe("attached");
  const second = await register("ambit");
  await applyTelemetry(
    store.db,
    batch([
      row(parent, {
        observedAt: time(11),
        attachedSensorIds: [second.serialNumber, "3C:DC:75:0B:F1:AA"],
        attachmentsObservedAt: time(11),
      }),
    ]),
  );
  await expect(
    acceptObservedMembership(store.db, actor, parent.assetTag, time(11)),
  ).rejects.toThrow("Register all");
  expect((await assetRow(child.id)).parentAssetId).toBe(parent.id);
  expect((await assetRow(second.id)).parentAssetId).toBeNull();
  await applyTelemetry(
    store.db,
    batch([
      row(parent, {
        observedAt: time(12),
        attachedSensorIds: [],
        attachmentsObservedAt: time(12),
      }),
    ]),
  );
  await acceptObservedMembership(store.db, actor, parent.assetTag, time(12));
  expect((await assetRow(child.id)).parentAssetId).toBeNull();
  expect((await readTimeline(store.db, child.assetTag))[0].kind).toBe("detached");
});
it("discovery only adds candidates, keeps dismissal and never invents measurement activity", async () => {
  const asset = await register("ambit");
  const rig = row(asset, {
    kind: "ambit",
    discoveryOnly: true,
    lastSeenAt: null,
  });
  await applyTelemetry(store.db, batch([rig, { ...rig, canonicalId: "3C:DC:75:0B:F1:BC" }]));
  expect((await assetRow(asset.id)).lastSeenAt).toBeNull();
  const [candidate] = await store.db
    .select()
    .from(s.unregisteredDevices)
    .where(eq(s.unregisteredDevices.canonicalId, "3C:DC:75:0B:F1:BC"));
  await store.db
    .update(s.unregisteredDevices)
    .set({ dismissedAt: new Date() })
    .where(eq(s.unregisteredDevices.id, candidate.id));
  await applyTelemetry(
    store.db,
    batch([{ ...rig, canonicalId: candidate.canonicalId, observedAt: time(12) }]),
  );
  const [again] = await store.db
    .select()
    .from(s.unregisteredDevices)
    .where(eq(s.unregisteredDevices.id, candidate.id));
  expect(again.dismissedAt).not.toBeNull();
  expect(again.lastSeenAt.toISOString()).toBe(time(12));
});
it("daily counts are replaced idempotently and separate units remain separate", async () => {
  const first = await register();
  const second = await register();
  const input: TelemetryBatch = {
    observations: [],
    daily: [first, second].map((asset) => ({
      kind: "ambyte",
      canonicalId: asset.serialNumber,
      catalog: "prod",
      day: "2026-10-25",
      samples: 3,
    })),
  };
  await applyTelemetry(store.db, input);
  await applyTelemetry(store.db, input);
  const rows = await store.db.select().from(s.telemetryDaily);
  expect(
    rows
      .filter((value) => [first.id, second.id].includes(value.assetId))
      .map((value) => value.samples),
  ).toEqual([3, 3]);
});
it("sync failure is recorded safely, releases lock, and successful runs choose 90 then 2 days", async () => {
  const failed = await runTelemetrySync(store, {
    read: async () => {
      throw new Error("secret-token-do-not-store");
    },
  });
  expect(failed.status).toBe("failed");
  expect(failed.error).not.toContain("secret-token");
  const windows: number[] = [];
  const source = {
    read: async (window: 2 | 90) => {
      windows.push(window);
      return batch([]);
    },
  };
  expect((await runTelemetrySync(store, source)).status).toBe("success");
  expect((await runTelemetrySync(store, source)).status).toBe("success");
  expect(windows).toEqual([90, 2]);
});
it("forces a one-off 90-day reconciliation despite prior success without changing automatic windows or prior history", async () => {
  const previous = await store.db.select().from(s.syncRuns);
  expect(previous.some((run) => run.status === "success")).toBe(true);
  const windows: number[] = [];
  const source = {
    read: async (days: 2 | 90) => {
      windows.push(days);
      return batch([]);
    },
  };
  const full = await runTelemetrySync(store, source, { windowDays: 90 });
  expect(full.status).toBe("success");
  expect(full.stats).toMatchObject({ windowDays: 90 });
  const incremental = await runTelemetrySync(store, source, { windowDays: 2 });
  expect(incremental.status).toBe("success");
  expect(incremental.stats).toMatchObject({ windowDays: 2 });
  const automatic = await runTelemetrySync(store, source);
  expect(automatic.status).toBe("success");
  expect(automatic.stats).toMatchObject({ windowDays: 2 });
  expect(windows).toEqual([90, 2, 2]);
  const after = await store.db.select().from(s.syncRuns);
  expect(after).toHaveLength(previous.length + 3);
  for (const run of previous) expect(after.find((row) => row.id === run.id)).toEqual(run);
});
it("preserves older persisted discovery first-seen while accepting an earlier fleet fact", async () => {
  const observation: TelemetryObservation = {
    kind: "ambit",
    canonicalId: "11:22:33:44:55:66",
    catalog: "open_jii_prod",
    observedAt: time(10),
    firstSeenAt: time(6),
    lastSeenAt: null,
  };
  const candidate = async () =>
    (
      await store.db
        .select()
        .from(s.unregisteredDevices)
        .where(eq(s.unregisteredDevices.canonicalId, observation.canonicalId))
    )[0];
  await applyTelemetry(store.db, batch([observation]));
  expect((await candidate()).firstSeenAt.toISOString()).toBe(time(6));
  await applyTelemetry(
    store.db,
    batch([{ ...observation, observedAt: time(12), firstSeenAt: time(8) }]),
  );
  expect((await candidate()).firstSeenAt.toISOString()).toBe(time(6));
  await applyTelemetry(
    store.db,
    batch([{ ...observation, observedAt: time(13), firstSeenAt: time(4) }]),
  );
  expect((await candidate()).firstSeenAt.toISOString()).toBe(time(4));
});
it("records fleet freshness and fails stale generations without changing activity, faults or history", async () => {
  const asset = await register();
  const refreshedAt = new Date().toISOString();
  const success = await runTelemetrySync(store, {
    read: async () => ({
      ...batch([
        row(asset, {
          health: { clockSuspect: true },
          healthObservedAt: time(10),
        }),
      ]),
      daily: [
        {
          kind: "ambyte",
          canonicalId: asset.serialNumber,
          catalog: "open_jii_prod",
          day: "2026-10-25",
          samples: 7,
        },
      ],
      sourceRefresh: {
        refreshedAt,
        sourceWatermark: time(10),
        cutoff: refreshedAt,
        staleAfterMinutes: 30,
      },
    }),
  });
  expect(success.status).toBe("success");
  expect(success.stats).toMatchObject({
    sourceRefreshedAt: Date.parse(refreshedAt),
    sourceStaleAfterMinutes: 30,
  });
  const before = await assetRow(asset.id);
  const counts = await store.db
    .select()
    .from(s.telemetryDaily)
    .where(eq(s.telemetryDaily.assetId, asset.id));
  const timeline = await readTimeline(store.db, asset.assetTag);
  const failed = await runTelemetrySync(store, {
    read: async () => {
      throw new TelemetrySourceError(
        "stale",
        {
          contract_version: 1,
          refresh_id: "synthetic-generation",
          refreshed_at: refreshedAt,
          source_watermark: time(10),
          window_start: "2026-07-27",
          devices_count: 1,
          device_status_count: 1,
          refresh_interval_minutes: 10,
        },
        30,
      );
    },
  });
  expect(failed.status).toBe("failed");
  expect(failed.error).toContain("Fleet source stale");
  expect(failed.stats).toMatchObject({
    sourceStale: 1,
    sourceRefreshedAt: Date.parse(refreshedAt),
  });
  expect(await assetRow(asset.id)).toEqual(before);
  expect(await errors(asset.id)).toHaveLength(1);
  expect(
    await store.db.select().from(s.telemetryDaily).where(eq(s.telemetryDaily.assetId, asset.id)),
  ).toEqual(counts);
  expect(await readTimeline(store.db, asset.assetTag)).toEqual(timeline);
});
it("a pinned advisory lock excludes concurrent syncs without invoking their source", async () => {
  const connection = await store.client.reserve();
  try {
    await connection`select pg_advisory_lock(742014)`;
    let calls = 0;
    const result = await runTelemetrySync(store, {
      read: async () => {
        calls++;
        return batch([]);
      },
    });
    expect(result.status).toBe("skipped");
    expect(calls).toBe(0);
  } finally {
    await connection`select pg_advisory_unlock(742014)`;
    connection.release();
  }
});
it("the next lock owner closes an abandoned attempt and preserves fresh queued callers", async () => {
  const [fresh] = await store.db.insert(s.syncRuns).values({ status: "queued" }).returning();
  const [interrupted] = await store.db
    .insert(s.syncRuns)
    .values({ status: "queued", startedAt: new Date(Date.now() - 7200000) })
    .returning();
  const next = await runTelemetrySync(store, { read: async () => batch([]) });
  expect(next.status).toBe("success");
  const [old] = await store.db.select().from(s.syncRuns).where(eq(s.syncRuns.id, interrupted.id));
  expect(old.status).toBe("failed");
  expect(old.finishedAt).not.toBeNull();
  const [waiting] = await store.db.select().from(s.syncRuns).where(eq(s.syncRuns.id, fresh.id));
  expect(waiting.status).toBe("queued");
});
it("a parent snapshot cannot override newer child evidence accepted on another gateway", async () => {
  const first = await register();
  const second = await register();
  const child = await register("ambit");
  await applyTelemetry(
    store.db,
    batch([
      row(first, {
        attachedSensorIds: [child.serialNumber],
        attachmentsObservedAt: time(10),
      }),
    ]),
  );
  await applyTelemetry(
    store.db,
    batch([
      row(second, {
        observedAt: time(11),
        attachedSensorIds: [child.serialNumber],
        attachmentsObservedAt: time(11),
      }),
    ]),
  );
  await acceptObservedMembership(store.db, actor, second.assetTag, time(11));
  const before = await readTimeline(store.db, child.assetTag);
  await expect(acceptObservedMembership(store.db, actor, first.assetTag, time(10))).rejects.toThrow(
    /newer telemetry/i,
  );
  expect((await assetRow(child.id)).parentAssetId).toBe(second.id);
  expect(await readTimeline(store.db, child.assetTag)).toHaveLength(before.length);
});
it("concurrent syncs complete without borrowing a second connection from a saturated pool", async () => {
  const limited = await testDatabase(2, true);
  const source = {
    read: async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return batch([]);
    },
  };
  const runs = [runTelemetrySync(limited, source), runTelemetrySync(limited, source)];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const results = await Promise.race([
      Promise.all(runs),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Syncs exhausted the connection pool")), 1500);
      }),
    ]);
    expect(results.map((run) => run.status).sort()).toEqual(["skipped", "success"]);
  } finally {
    if (timer) clearTimeout(timer);
    await limited.client.end({ timeout: 0 });
    await Promise.allSettled(runs);
    await limited.dispose();
  }
});
it("a one-connection pool makes progress and keeps durable attempt failure after owner termination", async () => {
  const limited = await testDatabase(1, true);
  try {
    await bootstrapTypes(limited.db);
    const [type] = await limited.db
      .select()
      .from(s.assetTypes)
      .where(eq(s.assetTypes.key, "ambyte"));
    const [unit] = await limited.db
      .insert(s.assets)
      .values({
        assetTag: "AMY-9001",
        typeId: type.id,
        serialNumber: "20:6E:F1:00:FF:01",
      })
      .returning();
    const result = await runTelemetrySync(limited, {
      read: async () => {
        const attempts = await limited.inspect`select status from sync_runs`;
        expect(attempts.map((attempt) => attempt.status)).toEqual(["queued"]);
        const owners =
          await limited.admin`select pid from pg_stat_activity where datname=${limited.name} and state='idle in transaction'`;
        expect(owners).toHaveLength(1);
        await limited.admin`select pg_terminate_backend(${owners[0].pid})`;
        await new Promise((resolve) => setTimeout(resolve, 30));
        return {
          observations: [
            row(unit, {
              firmware: "must-not-commit",
              firmwareObservedAt: time(10),
              healthObservedAt: time(10),
              health: { clockSuspect: true },
            }),
            row(unit, { canonicalId: "20:6E:F1:00:FF:02" }),
          ],
          daily: [
            {
              kind: "ambyte",
              canonicalId: unit.serialNumber,
              catalog: "prod",
              day: "2026-10-25",
              samples: 1,
            },
          ],
        };
      },
    });
    expect(result.status).toBe("failed");
    await new Promise((resolve) => setTimeout(resolve, 60));
    const [unchanged] = await limited.db.select().from(s.assets).where(eq(s.assets.id, unit.id));
    expect(unchanged.fwVersion).toBeNull();
    expect(unchanged.lastSeenAt).toBeNull();
    expect(await limited.db.select().from(s.errors)).toHaveLength(0);
    expect(await limited.db.select().from(s.unregisteredDevices)).toHaveLength(0);
    expect(await limited.db.select().from(s.telemetryDaily)).toHaveLength(0);
    const [attempt] = await limited.db.select().from(s.syncRuns);
    expect(attempt.status).toBe("failed");
    expect(attempt.finishedAt).not.toBeNull();
    expect((await runTelemetrySync(limited, { read: async () => batch([]) })).status).toBe(
      "success",
    );
  } finally {
    await limited.dispose();
  }
});
it("unavailable rollback bookkeeping leaves a durable attempt for later orphan recovery", async () => {
  const limited = await testDatabase(1, true);
  try {
    const failed = await runTelemetrySync(limited, {
      read: async () => {
        const owners =
          await limited.admin`select pid from pg_stat_activity where datname=${limited.name} and state='idle in transaction'`;
        await limited.client.end({ timeout: 0 });
        await limited.admin`select pg_terminate_backend(${owners[0].pid})`;
        await new Promise((resolve) => setTimeout(resolve, 30));
        return batch([]);
      },
    });
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("bookkeeping may be incomplete");
    const attempts = await limited.inspect`select id,status from sync_runs`;
    expect(attempts.map((attempt) => attempt.status)).toEqual(["queued"]);
    const recovery = {
      db: drizzle(limited.inspect, { schema: s }),
      client: limited.inspect,
      createSyncClient: limited.createSyncClient,
    };
    await recovery.db
      .update(s.syncRuns)
      .set({ startedAt: new Date(Date.now() - 7200000) })
      .where(eq(s.syncRuns.id, attempts[0].id));
    expect((await runTelemetrySync(recovery, { read: async () => batch([]) })).status).toBe(
      "success",
    );
    const [interrupted] = await recovery.db
      .select()
      .from(s.syncRuns)
      .where(eq(s.syncRuns.id, attempts[0].id));
    expect(interrupted.status).toBe("failed");
    expect(interrupted.error).toContain("interrupted");
  } finally {
    await limited.dispose();
  }
});

it("does not recollect an erased operator or coordinates while measurements and firmware keep updating", async () => {
  const { operatorIdentifierHash } =
    await import("../../../../privacy/core/rules/privacy-identifiers.server.ts");
  const operatorId = "f4dc0af4-7281-46c6-8f04-933bdcb8d799";
  const owner = drizzle(store.inspect, { schema: s });
  await owner
    .insert(s.telemetryPrivacySuppressions)
    .values({ identifierHash: operatorIdentifierHash(operatorId) });
  await expect(
    store.db.insert(s.telemetryPrivacySuppressions).values({ identifierHash: "forged" }),
  ).rejects.toThrow();
  const asset = await register();
  await applyTelemetry(store.db, {
    observations: [
      row(asset, {
        lastUserId: operatorId.toUpperCase(),
        latitude: 52,
        longitude: 5,
        firmware: "private-safe",
        firmwareObservedAt: time(10),
      }),
    ],
    daily: [
      {
        kind: "ambyte",
        canonicalId: asset.serialNumber,
        catalog: "prod",
        day: "2026-10-25",
        samples: 7,
      },
    ],
  });
  expect(await assetRow(asset.id)).toMatchObject({
    lastSeenBy: null,
    lastSeenLat: null,
    lastSeenLon: null,
    lastSeenAt: new Date(time(10)),
    fwVersion: "private-safe",
  });
  expect(
    await store.db.select().from(s.telemetryDaily).where(eq(s.telemetryDaily.assetId, asset.id)),
  ).toEqual([expect.objectContaining({ samples: 7 })]);
  await applyTelemetry(
    store.db,
    batch([
      row(asset, {
        lastSeenAt: time(11),
        lastUserId: "another-operator",
        latitude: 51,
        longitude: 4,
      }),
    ]),
  );
  expect(await assetRow(asset.id)).toMatchObject({
    lastSeenBy: "another-operator",
    lastSeenLat: 51,
    lastSeenLon: 4,
  });
});
