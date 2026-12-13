import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { RequestCommandData } from "../../../core/models/request.ts";
import { closeCompletedProposal } from "../../services/proposal-lifecycle.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function decideRequest(
  tx: Transaction,
  actor: Actor,
  command: Extract<RequestCommandData, { action: "decideRequest" }>,
  now: Date,
) {
  const [request] = await tx.select().from(s.requests).where(eq(s.requests.id, command.id));
  if (!request || !["requested", "approved"].includes(request.status))
    throw new Error("Only an open request can be decided");
  if (command.decision !== "cancelled" && request.status !== "requested")
    throw new Error("This request has already been decided");
  await tx
    .update(s.requests)
    .set({ status: command.decision, decidedBy: actor.id, decidedAt: now })
    .where(eq(s.requests.id, request.id));
  await writeEvent(tx, actor.id, `request_${command.decision}`, null, {
    requestId: request.id,
    decision: command.decision,
  });
  if (request.proposalId) await closeCompletedProposal(tx, actor.id, request.proposalId);
  return { id: request.id };
}
