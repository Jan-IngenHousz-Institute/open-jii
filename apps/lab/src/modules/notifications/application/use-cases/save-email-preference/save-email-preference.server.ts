import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { writeEvent } from "../../../../equipment/application/services/register-events.server.ts";
import { requireRole } from "../../../../identity/core/rules/auth-policy.ts";
export async function saveEmailPreference(db: Database, actor: Actor, enabled: boolean) {
  requireRole(actor.role, "user");
  await domainTransaction(db, async (tx) => {
    await tx
      .insert(s.notificationPreferences)
      .values({ userId: actor.id, emailEnabled: enabled })
      .onConflictDoUpdate({
        target: s.notificationPreferences.userId,
        set: { emailEnabled: enabled },
      });
    await writeEvent(tx, actor.id, "notification_preference_changed", null, {
      emailEnabled: enabled,
    });
  });
  return { saved: true };
}
