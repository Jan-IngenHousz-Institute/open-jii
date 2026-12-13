import { and, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { initialAccess } from "../../../core/rules/access-policy.server.ts";
import { isRetiredProviderIdentity } from "../../../infrastructure/repositories/admission.repository.server.ts";

export async function bootstrapAccess(
  db: Database,
  environment: Record<string, string | undefined>,
) {
  return db.transaction(async (tx) => {
    const users = await tx
      .select()
      .from(s.user)
      .where(and(eq(s.user.accessBackfillPending, true), eq(s.user.accessStatus, "pending")))
      .orderBy(s.user.id)
      .for("update");
    for (const user of users) {
      const accounts = await tx.select().from(s.account).where(eq(s.account.userId, user.id));
      const account = accounts.length === 1 ? accounts[0] : undefined;
      const admission = initialAccess(environment, {
        retired: account
          ? await isRetiredProviderIdentity(tx, account.providerId, account.accountId)
          : false,
        providerId: account?.providerId,
        accountId: account?.accountId,
        email: user.email,
        emailVerified: user.emailVerified,
        admittedOrgId: user.admittedOrgId,
      });
      const accessStatus = user.banned ? "pending" : admission.accessStatus;
      // Roles and bans remain administrator-owned. Only the undecided upgrade marker is consumed.
      await tx
        .update(s.user)
        .set({
          accessStatus,
          accessBackfillPending: false,
          updatedAt: new Date(),
        })
        .where(eq(s.user.id, user.id));
      await tx.insert(s.events).values({
        kind: "access_migrated",
        actor: "system:bootstrap:access",
        payload: {
          userId: user.id,
          accessStatus,
          reason:
            accessStatus === "approved"
              ? "Current preapproval rule admits this account"
              : "Administrator approval is required",
        },
      });
    }
    return users.length;
  });
}
