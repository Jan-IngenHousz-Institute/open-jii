import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { privacyRequestInput } from "../../../core/models/privacy-request.ts";
import { personalScope } from "../../../infrastructure/repositories/personal-data.repository.server.ts";
import { activeCustodyCount } from "../../services/personal-custody.server.ts";
export async function submitPrivacyRequest(
  db: Database,
  userId: string,
  input: z.input<typeof privacyRequestInput>,
) {
  const data = privacyRequestInput.parse(input);
  return domainTransaction(db, async (tx) => {
    const scope = await personalScope(tx, userId);
    const [existing] = await tx
      .select()
      .from(s.privacyRequests)
      .where(
        and(
          eq(s.privacyRequests.userId, userId),
          eq(s.privacyRequests.kind, data.kind),
          sql`${s.privacyRequests.status} <> 'completed'`,
        ),
      );
    if (existing) throw new Error("This request is already in the review queue");
    const [row] = await tx
      .insert(s.privacyRequests)
      .values({
        userId,
        ...data,
        status: activeCustodyCount(scope) > 0 ? "blocked" : "pending",
      })
      .returning();
    await tx.insert(s.events).values({
      actor: userId,
      kind: "privacy_requested",
      payload: { userId, caseId: row.id, requestKind: row.kind },
    });
    return { id: row.id, status: row.status };
  });
}
