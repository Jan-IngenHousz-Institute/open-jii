import { eq } from "drizzle-orm";

import type { Actor } from "../../../../../common/transaction.server.ts";
import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { proposalMessageInput } from "../../../core/models/proposal.ts";
import { proposalRecordById } from "../../services/proposal-access.server.ts";
import { requireProposalMessageSlot } from "../../services/proposal-limits.server.ts";
import { writeProposalMessage } from "../../services/proposal-messages.server.ts";
export async function postProposalMessage(
  db: Database,
  actor: Actor,
  input: typeof proposalMessageInput._input,
) {
  const data = proposalMessageInput.parse(input);
  return domainTransaction(db, async (tx) => {
    const proposal = await proposalRecordById(tx, actor, data.id);
    if (proposal.status === "draft")
      throw new Error("Submit the proposal before starting a conversation");
    if (
      data.extensionDate &&
      (proposal.requesterUserId !== actor.id || proposal.status !== "approved")
    )
      throw new Error("Only the requester of an approved proposal can ask for an extension");
    if (data.extensionDate && new Date(`${data.extensionDate}T23:59:00Z`) <= new Date())
      throw new Error("Choose a future return date");
    const [existing] = await tx
      .select()
      .from(s.proposalMessages)
      .where(eq(s.proposalMessages.id, data.messageId));
    if (existing) {
      if (
        existing.proposalId !== proposal.id ||
        existing.authorUserId !== actor.id ||
        existing.body !== data.body
      )
        throw new Error("This message identifier has already been used");
      return { id: existing.id };
    }
    if (proposal.requesterUserId === actor.id)
      await requireProposalMessageSlot(tx, actor.id, new Date());
    const saved = await writeProposalMessage(
      tx,
      actor,
      proposal.id,
      data.body,
      data.messageId,
      data.extensionDate,
    );
    return { id: saved.id };
  });
}
