import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { personalScope } from "../../../infrastructure/repositories/personal-data.repository.server.ts";
import { activeCustodyCount } from "../../services/personal-custody.server.ts";
export async function privacyQueue(db: Database) {
  const rows = await db
    .select({
      request: s.privacyRequests,
      name: s.user.name,
      email: s.user.email,
    })
    .from(s.privacyRequests)
    .innerJoin(s.user, eq(s.user.id, s.privacyRequests.userId))
    .orderBy(s.privacyRequests.requestedAt);
  return Promise.all(
    rows.map(async (r) => {
      const scope = await personalScope(db, r.request.userId);
      return {
        ...r,
        activeCustody: activeCustodyCount(scope),
        conflictingContactLinks: scope.conflictingLinkedPeople.length,
      };
    }),
  );
}
