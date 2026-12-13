import { eq, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
export async function nextProposalReference(tx: Transaction) {
  const [counter] = await tx
    .update(s.proposalCounters)
    .set({ nextValue: sql`${s.proposalCounters.nextValue}+1` })
    .where(eq(s.proposalCounters.key, "proposal"))
    .returning();
  if (!counter)
    throw new Error(
      "Proposal configuration is missing. Ask an administrator to run reference bootstrap.",
    );
  return `P-${String(counter.nextValue - 1).padStart(4, "0")}`;
}
