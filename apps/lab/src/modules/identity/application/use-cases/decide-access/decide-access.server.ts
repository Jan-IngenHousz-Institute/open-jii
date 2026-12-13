import { eq, inArray } from "drizzle-orm";
import type { z } from "zod";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { accessDecisionInput } from "../../../core/models/access-request.ts";
import { requireApproved, requireRole } from "../../../core/rules/auth-policy.ts";
export async function decideAccess(
  db: Database,
  actorId: string,
  input: z.input<typeof accessDecisionInput>,
) {
  const data = accessDecisionInput.parse(input);
  return domainTransaction(db, async (tx) => {
    // Lock the actor and target in a stable order, including concurrent offboarding.
    const users = await tx
      .select()
      .from(s.user)
      .where(inArray(s.user.id, [actorId, data.userId]))
      .orderBy(s.user.id)
      .for("update");
    const actor = users.find((user) => user.id === actorId);
    const [closedActor] = await tx
      .select()
      .from(s.accountClosures)
      .where(eq(s.accountClosures.userId, actorId));
    if (!actor || closedActor || actor.banned) throw new Error("Unauthorized");
    requireApproved(actor.accessStatus);
    requireRole(actor.role, "admin");
    if (data.userId === actorId) throw new Error("Ask another administrator to change your access");
    const target = users.find((user) => user.id === data.userId);
    if (!target) throw new Error("Account not found");
    const [request] = await tx
      .select()
      .from(s.accessRequests)
      .where(eq(s.accessRequests.userId, data.userId));
    if (data.decision === "reject" && (target.accessStatus !== "pending" || !request))
      throw new Error("Only a pending request can be rejected");
    if (data.decision === "revoke" && target.accessStatus !== "approved")
      throw new Error("Only an approved account can have access removed");
    if (data.decision === "approve" && target.accessStatus === "approved")
      throw new Error("Account already approved");
    const status =
      data.decision === "approve"
        ? "approved"
        : data.decision === "reject"
          ? "rejected"
          : "revoked";
    await tx
      .update(s.user)
      .set({
        accessStatus: status,
        accessBackfillPending: false,
        updatedAt: new Date(),
      })
      .where(eq(s.user.id, data.userId));
    if (request)
      await tx
        .update(s.accessRequests)
        .set({ decidedAt: new Date(), decisionReason: data.reason })
        .where(eq(s.accessRequests.userId, data.userId));
    // Rotate authority on approval too. The account signs in again with its new access.
    await tx.delete(s.session).where(eq(s.session.userId, data.userId));
    await tx.insert(s.events).values({
      kind: `access_${status}`,
      actor: actorId,
      payload: {
        userId: data.userId,
        previousStatus: target.accessStatus,
        reason: data.reason,
      },
    });
    return { ok: true };
  });
}
