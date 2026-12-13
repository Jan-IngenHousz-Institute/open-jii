import { eq } from "drizzle-orm";
import type { z } from "zod";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { accessRequestInput } from "../../../core/models/access-request.ts";
import { enqueueAccessNotifications } from "../../services/access-request-notifications.server.ts";
export async function submitAccessRequest(
  db: Database,
  userId: string,
  input: z.input<typeof accessRequestInput>,
) {
  const data = accessRequestInput.parse(input);
  return domainTransaction(db, async (tx) => {
    const [user] = await tx.select().from(s.user).where(eq(s.user.id, userId)).for("update");
    const [closed] = await tx
      .select()
      .from(s.accountClosures)
      .where(eq(s.accountClosures.userId, userId));
    if (!user || closed || user.banned || user.accessStatus !== "pending")
      throw new Error("This account cannot submit an access request");
    const [existing] = await tx
      .select()
      .from(s.accessRequests)
      .where(eq(s.accessRequests.userId, userId));
    if (existing) throw new Error("Your access request has already been submitted");
    await tx.insert(s.accessRequests).values({ userId, ...data });
    await tx.update(s.user).set({ accessBackfillPending: false }).where(eq(s.user.id, userId));
    const [event] = await tx
      .insert(s.events)
      .values({ kind: "access_requested", actor: userId, payload: { userId } })
      .returning();
    await enqueueAccessNotifications(tx, event.id);
    return { ok: true };
  });
}
