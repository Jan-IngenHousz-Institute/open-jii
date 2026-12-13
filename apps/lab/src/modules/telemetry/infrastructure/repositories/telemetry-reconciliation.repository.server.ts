import { and, eq, isNull, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";

export async function readOpenTelemetryFault(tx: Transaction, assetId: string, code: string) {
  return tx
    .select()
    .from(s.errors)
    .where(
      and(
        eq(s.errors.assetId, assetId),
        eq(s.errors.code, code),
        eq(s.errors.source, "openjii"),
        isNull(s.errors.resolvedAt),
      ),
    );
}

export async function insertTelemetryFault(tx: Transaction, changes: typeof s.errors.$inferInsert) {
  return tx.insert(s.errors).values(changes).returning();
}

export async function resolveTelemetryFault(
  tx: Transaction,
  id: string,
  changes: Partial<typeof s.errors.$inferInsert>,
) {
  return tx.update(s.errors).set(changes).where(eq(s.errors.id, id));
}

export async function acquireTelemetryDomainLock(tx: Transaction) {
  return tx.execute(sql`select pg_advisory_xact_lock(742013)`);
}

export async function readTelemetryPrivacySuppressions(tx: Transaction) {
  return tx.select().from(s.telemetryPrivacySuppressions);
}

export async function readRegisteredTelemetryUnits(tx: Transaction) {
  return tx
    .select({ asset: s.assets, kind: s.assetTypes.key })
    .from(s.assets)
    .innerJoin(s.assetTypes, eq(s.assets.typeId, s.assetTypes.id));
}

export async function readUnregisteredTelemetryDevice(
  tx: Transaction,
  kind: (typeof s.unregisteredDevices.$inferSelect)["kind"],
  serial: string,
) {
  return tx
    .select()
    .from(s.unregisteredDevices)
    .where(
      and(eq(s.unregisteredDevices.kind, kind), eq(s.unregisteredDevices.canonicalId, serial)),
    );
}

export async function insertUnregisteredTelemetryDevice(
  tx: Transaction,
  changes: typeof s.unregisteredDevices.$inferInsert,
) {
  return tx.insert(s.unregisteredDevices).values(changes);
}

export async function updateUnregisteredTelemetryDevice(
  tx: Transaction,
  id: string,
  changes: Partial<typeof s.unregisteredDevices.$inferInsert>,
) {
  return tx.update(s.unregisteredDevices).set(changes).where(eq(s.unregisteredDevices.id, id));
}

export async function deleteUnregisteredTelemetryDevice(
  tx: Transaction,
  kind: (typeof s.unregisteredDevices.$inferSelect)["kind"],
  serial: string,
) {
  return tx
    .delete(s.unregisteredDevices)
    .where(
      and(eq(s.unregisteredDevices.kind, kind), eq(s.unregisteredDevices.canonicalId, serial)),
    );
}

export async function updateTelemetryUnit(
  tx: Transaction,
  id: string,
  changes: Partial<typeof s.assets.$inferInsert>,
) {
  return tx.update(s.assets).set(changes).where(eq(s.assets.id, id));
}

export async function upsertTelemetryDailyCount(
  tx: Transaction,
  row: { assetId: string; day: string; samples: number },
) {
  return tx
    .insert(s.telemetryDaily)
    .values(row)
    .onConflictDoUpdate({
      target: [s.telemetryDaily.assetId, s.telemetryDaily.day],
      set: { samples: row.samples },
    });
}
