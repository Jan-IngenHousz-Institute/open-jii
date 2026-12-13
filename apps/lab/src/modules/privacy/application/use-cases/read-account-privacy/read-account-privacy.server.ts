import { desc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { personalScope } from "../../../infrastructure/repositories/personal-data.repository.server.ts";
import { activeCustodyCount } from "../../services/personal-custody.server.ts";
export async function accountPrivacy(db: Database, userId: string) {
  const scope = await personalScope(db, userId);
  return {
    activeCustody: activeCustodyCount(scope),
    conflictingContactLinks: scope.conflictingLinkedPeople.length,
    cases: await db
      .select()
      .from(s.privacyRequests)
      .where(eq(s.privacyRequests.userId, userId))
      .orderBy(desc(s.privacyRequests.requestedAt)),
    accepted: await db
      .select()
      .from(s.termsAcceptances)
      .where(eq(s.termsAcceptances.userId, userId)),
  };
}
