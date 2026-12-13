import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import { assetTypes } from "../../../../db/schema.ts";
import { referenceInstrumentTypes } from "../../core/models/reference-types.ts";
import type { ReferenceTypeConflict } from "../../core/models/reference-types.ts";
export async function referenceTypePreflight(db: Database | Transaction) {
  const existing = await db.select().from(assetTypes);
  const conflicts: ReferenceTypeConflict[] = [];
  const missing: (typeof assetTypes.$inferInsert)[] = [];
  for (const desired of referenceInstrumentTypes) {
    const keyed = existing.find((type) => type.key === desired.key);
    const conflicting = existing.filter(
      (type) =>
        (type.key === desired.key && type.labelPrefix !== desired.labelPrefix) ||
        (type.labelPrefix === desired.labelPrefix && type.key !== desired.key),
    );
    if (conflicting.length) {
      const existingTypes = conflicting.map(({ id, key, name, labelPrefix }) => ({
        id,
        key,
        name,
        labelPrefix,
      }));
      conflicts.push({
        expectedKey: desired.key,
        expectedPrefix: desired.labelPrefix,
        existingTypes,
        notice: `${desired.name} (${desired.key}, ${desired.labelPrefix}) conflicts with ${existingTypes.map((type) => `${type.name} (${type.key}, ${type.labelPrefix})`).join(" and ")}. Affected kit rules are inactive until an administrator maps them to a type.`,
      });
    } else if (!keyed) missing.push(desired);
  }
  return { conflicts, missing };
}
