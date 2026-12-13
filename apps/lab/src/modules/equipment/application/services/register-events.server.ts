import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import { enqueueProposalNotifications } from "../../../notifications/application/services/proposal-notifications.server.ts";
import { enqueueRequestNotifications } from "../../../notifications/application/services/request-notifications.server.ts";
export async function writeEvent(
  tx: Transaction,
  actor: string,
  kind: string,
  assetId: string | null,
  payload: s.JsonObject = {},
  ts?: Date,
) {
  // A request may have authenticated before waiting for a privacy operation.
  // Check again inside the transaction before persisting its actor identity.
  if (!actor.startsWith("system:")) {
    const [current] = await tx.select({ id: s.user.id }).from(s.user).where(eq(s.user.id, actor));
    const [closed] = await tx
      .select()
      .from(s.accountClosures)
      .where(eq(s.accountClosures.userId, actor));
    if (!current || closed) throw new Error("The acting account is closed or no longer exists");
  }

  // Custody events keep their ordinary payload and identify the private proposal.
  if (!payload.proposalId) {
    let requestId = typeof payload.requestId === "string" ? payload.requestId : null;
    if (!requestId && typeof payload.allocationId === "string") {
      const [allocation] = await tx
        .select()
        .from(s.allocations)
        .where(eq(s.allocations.id, payload.allocationId));
      requestId = allocation?.requestId ?? null;
    }
    if (requestId) {
      const [request] = await tx.select().from(s.requests).where(eq(s.requests.id, requestId));
      if (request?.proposalId) payload = { ...payload, requestId, proposalId: request.proposalId };
    }
  }
  const [event] = await tx
    .insert(s.events)
    .values({ actor, kind, assetId, payload, ts })
    .returning();
  await enqueueRequestNotifications(tx, event.id, kind, payload);
  await enqueueProposalNotifications(tx, event.id, kind, payload, actor);
  return event;
}
