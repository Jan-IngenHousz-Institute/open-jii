import { and, eq, isNotNull } from "drizzle-orm";

import type { DbOrTx } from "./database.ts";
import { profiles, users } from "./schema.ts";

// Orders work that needs an open account against its closure, which takes the lock in update
// mode. The users row always exists; shared mode keeps one person's concurrent writes unqueued.
// Grant writes lock user, organization, resource, then grants, so no cycle.
export async function lockUserAccount(
  tx: DbOrTx,
  userId: string,
  mode: "share" | "update" = "share",
): Promise<boolean> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .for(mode === "share" ? "share" : "update");
  return rows.length > 0;
}

// Closure stamps profiles.deleted_at, inserting a tombstone when there was no profile, so a
// missing profile means someone still onboarding.
export async function isLivingUser(tx: DbOrTx, userId: string): Promise<boolean> {
  const closed = await tx
    .select({ userId: profiles.userId })
    .from(profiles)
    .where(and(eq(profiles.userId, userId), isNotNull(profiles.deletedAt)))
    .limit(1);

  return closed.length === 0;
}
