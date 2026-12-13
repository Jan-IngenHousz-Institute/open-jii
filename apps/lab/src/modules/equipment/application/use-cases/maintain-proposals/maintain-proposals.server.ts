import { eq, sql } from "drizzle-orm";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { enqueueOverdueDigest } from "../../../../notifications/application/use-cases/queue-overdue-digest/queue-overdue-digest.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";

export async function maintainProposals(
  db: Database,
  environment: Record<string, string | undefined>,
  now = new Date(),
) {
  // Restore drills disable delivery before any timer or database access.
  if (environment.NOTIFICATIONS_DELIVERY === "disabled")
    return { reminded: 0, deleted: 0, overdue: 0 };
  return domainTransaction(db, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(742015)`);
    const result = { reminded: 0, deleted: 0, overdue: 0 };
    const actor = "system:proposals";
    const drafts = await tx.select().from(s.proposals).where(eq(s.proposals.status, "draft"));
    for (const proposal of drafts) {
      const age = now.getTime() - proposal.updatedAt.getTime();
      if (age >= 90 * 86400000) {
        await writeEvent(tx, actor, "proposal_draft_deleted", null, {
          proposalId: proposal.id,
          reference: proposal.reference,
        });
        await tx
          .update(s.notificationOutbox)
          .set({
            message: {
              event: "test",
              requestId: null,
              items: "",
              startsAt: "",
              endsAt: "",
            },
            status: "skipped",
            claimToken: null,
            finishedAt: now,
            lastError: null,
          })
          .where(sql`${s.notificationOutbox.message}->>'proposalId' = ${proposal.id}`);
        await tx.delete(s.proposals).where(eq(s.proposals.id, proposal.id));
        result.deleted++;
      } else if (age >= 60 * 86400000 && !proposal.draftReminderAt) {
        await tx
          .update(s.proposals)
          .set({ draftReminderAt: now })
          .where(eq(s.proposals.id, proposal.id));
        await writeEvent(tx, actor, "proposal_draft_reminder", null, {
          proposalId: proposal.id,
          reference: proposal.reference,
        });
        result.reminded++;
      }
    }
    result.overdue = await enqueueOverdueDigest(tx, now);
    return result;
  });
}
