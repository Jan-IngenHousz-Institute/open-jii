import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { requireApproved } from "../../../identity/core/rules/auth-policy.ts";
import {
  isOpenProposalActor,
  recheckOpenProposalActor,
} from "../../../identity/infrastructure/better-auth/open-proposals.server.ts";
export async function requireProposalActor(db: Database | Transaction, actor: Actor) {
  const [user] = await db.select().from(s.user).where(eq(s.user.id, actor.id));
  const [closed] = await db
    .select()
    .from(s.accountClosures)
    .where(eq(s.accountClosures.userId, actor.id));
  if (!user || closed || user.banned) throw new Error("This account cannot use proposals");
  if (isOpenProposalActor(actor) || user.accessStatus !== "approved") {
    await recheckOpenProposalActor(db, actor);
    return { ...user, role: "user" };
  }
  requireApproved(user.accessStatus);
  return user;
}
export async function requireProposalAdmin(db: Database | Transaction, actor: Actor) {
  const user = await requireProposalActor(db, actor);
  if (!user.role?.split(",").includes("admin")) throw new Error("Administrator access is required");
  return user;
}

export function requireProposalProjectSelection(
  actor: Actor,
  projectId: string | null | undefined,
) {
  if (isOpenProposalActor(actor) && projectId)
    throw new Error(
      "Describe the project in your notes. The equipment team links register projects during review",
    );
}
