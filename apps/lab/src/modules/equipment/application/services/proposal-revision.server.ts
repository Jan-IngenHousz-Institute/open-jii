import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { ProposalRecord } from "../../core/models/proposal.ts";
export async function touchProposal(tx: Transaction, proposal: ProposalRecord) {
  await tx
    .update(s.proposals)
    .set({ version: proposal.version + 1, updatedAt: new Date() })
    .where(eq(s.proposals.id, proposal.id));
}
