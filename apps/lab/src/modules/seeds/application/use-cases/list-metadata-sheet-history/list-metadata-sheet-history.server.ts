import { and, desc, eq, lt, or } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedMetadataHistoryInput } from "../../../core/models/metadata.ts";
import { metadataInput } from "../../../core/rules/metadata-input.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";
import { requireSeedExportTrial } from "../../services/trial-snapshot.server.ts";

export function listMetadataSheetHistory(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedRead(authorize, async (scope) => {
    const { trialId, cursor } = metadataInput(seedMetadataHistoryInput, raw);
    await requireSeedExportTrial(db, scope, trialId);
    const t = s.seedMetadataExports;
    const rows = await db
      .select({
        id: t.id,
        createdAt: t.createdAt,
        author: s.user.name,
        fields: t.fieldKeys,
      })
      .from(t)
      .innerJoin(s.user, eq(s.user.id, t.actorId))
      .where(
        seedWhere(
          scope,
          t,
          and(
            eq(t.trialId, trialId),
            cursor
              ? or(
                  lt(t.createdAt, new Date(cursor.createdAt)),
                  and(eq(t.createdAt, new Date(cursor.createdAt)), lt(t.id, cursor.id)),
                )
              : undefined,
          ),
        ),
      )
      .orderBy(desc(t.createdAt), desc(t.id))
      .limit(51);
    const page = rows.slice(0, 50);
    const last = page.at(-1);
    return {
      rows: page,
      nextCursor:
        rows.length > 50 && last ? { createdAt: last.createdAt.toISOString(), id: last.id } : null,
    };
  });
}
