import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { storedStockThreshold } from "../../../core/rules/status-threshold.ts";
import { canManageSeedCollection } from "../../services/seed-authorization.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";
import { statusCollectionWhere } from "../../services/status.server.ts";

export function getStatusSettings(db: Database, authorize: SeedAuthorization) {
  return seedRead(authorize, async (scope) => {
    const [row] = await db
      .select({
        grams: s.seedCollections.defaultLowGrams,
        seeds: s.seedCollections.defaultLowSeeds,
      })
      .from(s.seedCollections)
      .where(statusCollectionWhere(scope));
    if (!row) throw new SeedError("Seeds are unavailable");
    return {
      grams: storedStockThreshold(row.grams, "grams"),
      seeds: storedStockThreshold(row.seeds, "seeds"),
      canEditDefaults: await canManageSeedCollection(db, scope),
    };
  });
}
