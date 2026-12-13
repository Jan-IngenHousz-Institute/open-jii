import { sql } from "drizzle-orm";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import { assetTypes, events } from "../../../../../db/schema.ts";
import { referenceTypePreflight } from "../../../infrastructure/repositories/reference-types.repository.server.ts";
export async function bootstrapTypes(db: Database) {
  return domainTransaction(db, async (tx) => {
    // Inspect the entire reference catalogue before writing; preserve existing keys, prefixes and counters.
    const { conflicts, missing } = await referenceTypePreflight(tx);
    const priorConflicts = await tx
      .select({ payload: events.payload })
      .from(events)
      .where(sql`${events.kind} = 'type_bootstrap_conflict'`);
    for (const conflict of conflicts) {
      const signature = `${conflict.expectedKey}:${conflict.existingTypes
        .map((type) => `${type.id}:${type.key}:${type.labelPrefix}`)
        .sort()
        .join(",")}`;
      if (!priorConflicts.some((event) => event.payload.signature === signature))
        await tx.insert(events).values({
          actor: "system:bootstrap",
          kind: "type_bootstrap_conflict",
          payload: { ...conflict, signature },
        });
    }
    for (const type of missing) {
      const [inserted] = await tx.insert(assetTypes).values(type).returning();
      await tx.insert(events).values({
        actor: "system:bootstrap",
        kind: "type_created",
        payload: {
          typeId: inserted.id,
          key: inserted.key,
          kitRole: inserted.kitRole,
        },
      });
      if (inserted.kitRole !== "none")
        await tx.insert(events).values({
          actor: "system:bootstrap",
          kind: "type_kit_role_changed",
          payload: {
            typeId: inserted.id,
            before: "none",
            after: inserted.kitRole,
            reason: "Reference type initialization",
          },
        });
    }
    return { conflicts };
  });
}
