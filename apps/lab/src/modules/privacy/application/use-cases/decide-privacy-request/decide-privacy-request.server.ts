import { eq } from "drizzle-orm";
import type { z } from "zod";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { requireApproved, requireRole } from "../../../../identity/core/rules/auth-policy.ts";
import { privacyDecisionInput } from "../../../core/models/privacy-request.ts";
import { personalScope } from "../../../infrastructure/repositories/personal-data.repository.server.ts";
import { closeAccount } from "../close-account/close-account.server.ts";
export async function decidePrivacyRequest(
  db: Database,
  actor: Actor,
  input: z.input<typeof privacyDecisionInput>,
) {
  requireRole(actor.role, "admin");
  const data = privacyDecisionInput.parse(input);
  return domainTransaction(db, async (tx) => {
    // Authentication may have happened before this command waited for the lock.
    const [currentActor] = await tx
      .select()
      .from(s.user)
      .where(eq(s.user.id, actor.id))
      .for("update");
    const [closedActor] = await tx
      .select()
      .from(s.accountClosures)
      .where(eq(s.accountClosures.userId, actor.id));
    if (!currentActor || currentActor.banned || closedActor) throw new Error("Unauthorized");
    requireApproved(currentActor.accessStatus);
    requireRole(currentActor.role, "admin");
    const [request] = await tx
      .select()
      .from(s.privacyRequests)
      .where(eq(s.privacyRequests.id, data.id))
      .for("update");
    if (!request || request.status === "completed")
      throw new Error("This request is no longer open");
    if (request.userId === actor.id)
      throw new Error("Another administrator must review your request");
    const scope = await personalScope(tx, request.userId);
    const active =
      scope.ambiguousCustody > 0 || scope.allocations.some((a) => a.status === "active");
    let status: typeof s.privacyRequests.$inferSelect.status;
    let reviewAt: Date | null = null;
    if (data.decision === "retain") {
      if (!data.reviewAt || new Date(data.reviewAt) <= new Date())
        throw new Error("Set a future review date for justified retention");
      reviewAt = new Date(data.reviewAt);
      status = "retained";
    } else {
      if (active)
        throw new Error(
          "Return all active custody before closing the account or executing erasure. Record justified retention and arrange a human response.",
        );
      if (data.decision === "close" && request.kind !== "closure")
        throw new Error("This is an erasure request");
      if (data.decision === "approveErasure" && request.kind !== "erasure")
        throw new Error("This is an account closure request");
      if (data.decision === "approveErasure" && scope.conflictingLinkedPeople.length)
        throw new Error("Resolve conflicting contact identity links before erasure approval");
      await closeAccount(tx, request.userId);
      status = data.decision === "close" ? "completed" : "approved";
    }
    await tx
      .update(s.privacyRequests)
      .set({
        status,
        decidedBy: actor.id,
        decidedAt: new Date(),
        decisionReason: data.reason,
        reviewAt,
        completedAt: status === "completed" ? new Date() : null,
      })
      .where(eq(s.privacyRequests.id, request.id));
    await tx.insert(s.events).values({
      actor: actor.id,
      kind: "privacy_decided",
      payload: {
        userId: request.userId,
        caseId: request.id,
        decision: data.decision,
        reviewAt: reviewAt?.toISOString() ?? null,
      },
    });
    return { ok: true };
  });
}
