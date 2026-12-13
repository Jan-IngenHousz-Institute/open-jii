import type { Actor, Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import { writeEvent } from "./register-events.server.ts";
export async function writeProposalMessage(
  tx: Transaction,
  actor: Actor,
  proposalId: string,
  body: string,
  id?: string,
  extensionDate: string | null = null,
  notify = true,
) {
  const [saved] = await tx
    .insert(s.proposalMessages)
    // Use write time after the domain lock, not transaction-start now().
    .values({
      id,
      proposalId,
      authorUserId: actor.id,
      body,
      createdAt: new Date(),
    })
    .returning();
  await writeEvent(tx, actor.id, "proposal_message_posted", null, {
    proposalId,
    messageId: saved.id,
    author: actor.id,
    extensionDate,
    notify,
  });
  return saved;
}
