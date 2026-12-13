import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import { writeEvent } from "../../../../equipment/application/services/register-events.server.ts";
import { dismissOpenDiscoveries } from "../../../infrastructure/repositories/discoveries.repository.server.ts";

export function dismissDiscoveries(db: Database, actor: Actor, ids: string[]) {
  return domainTransaction(db, async (tx) => {
    const rows = await dismissOpenDiscoveries(tx, ids);
    for (const row of rows)
      await writeEvent(tx, actor.id, "discovery_dismissed", null, {
        kind: row.kind,
        serialNumber: row.canonicalId,
        catalog: row.catalog,
      });
    return { count: rows.length };
  });
}
