import { and, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getCollectionRecord(db: Database, authorize: SeedAuthorization) {
  return seedRead(authorize, async (scope) => {
    const [row] = await db
      .select()
      .from(s.seedCollections)
      .where(
        and(
          eq(s.seedCollections.organizationId, scope.organizationId),
          eq(s.seedCollections.id, scope.collectionId),
        ),
      );
    if (!row) throw new SeedError("Seeds are unavailable");
    return row;
  });
}
