import { and, desc, eq, gt, inArray, notExists, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";

const day = 24 * 60 * 60 * 1000;

function requireSlot(times: Date[], limit: number, label: string) {
  if (times.length < limit) return;
  const retryAt = new Date(times[limit - 1].getTime() + day);
  throw new Error(
    `You can send at most ${limit} ${label} in a rolling 24-hour period. Try again at ${retryAt.toISOString()} (UTC), or contact the equipment team if you need help with a larger batch.`,
  );
}

// Call only inside the domain transaction, after its advisory lock is held.
export async function requireProposalSubmissionSlot(tx: Transaction, actorId: string, now: Date) {
  // The immutable history includes resubmissions and survives cancellation.
  const rows = await tx
    .select({ ts: s.events.ts })
    .from(s.events)
    .where(
      and(
        eq(s.events.actor, actorId),
        inArray(s.events.kind, ["proposal_submitted", "proposal_resubmitted"]),
        gt(s.events.ts, new Date(now.getTime() - day)),
      ),
    )
    .orderBy(desc(s.events.ts))
    .limit(5);
  requireSlot(
    rows.map((row) => row.ts),
    5,
    "proposal submissions",
  );
}

export async function requireProposalMessageSlot(tx: Transaction, actorId: string, now: Date) {
  const rows = await tx
    .select({ ts: s.proposalMessages.createdAt })
    .from(s.proposalMessages)
    .innerJoin(s.proposals, eq(s.proposals.id, s.proposalMessages.proposalId))
    .where(
      and(
        eq(s.proposalMessages.authorUserId, actorId),
        // Queue review replies on others' proposals never consume a slot.
        eq(s.proposals.requesterUserId, actorId),
        // Generated decision reasons are queue actions, including self-review.
        notExists(
          tx
            .select({ id: s.events.id })
            .from(s.events)
            .where(
              and(
                eq(s.events.kind, "proposal_message_posted"),
                sql`${s.events.payload}->>'messageId' = ${s.proposalMessages.id}::text`,
                sql`${s.events.payload}->'notify' = 'false'::jsonb`,
              ),
            ),
        ),
        gt(s.proposalMessages.createdAt, new Date(now.getTime() - day)),
      ),
    )
    .orderBy(desc(s.proposalMessages.createdAt))
    .limit(30);
  requireSlot(
    rows.map((row) => row.ts),
    30,
    "proposal messages",
  );
}
