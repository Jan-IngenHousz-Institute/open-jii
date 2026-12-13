import { and, eq, inArray, sql } from "drizzle-orm";

import type { Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import { personalScope } from "../../../infrastructure/repositories/personal-data.repository.server.ts";
export async function closeAccount(tx: Transaction, userId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(742015)`);
  const scope = await personalScope(tx, userId);
  for (const person of scope.people)
    await tx.update(s.people).set({ deactivatedAt: new Date() }).where(eq(s.people.id, person.id));
  await tx.insert(s.accountClosures).values({ userId }).onConflictDoNothing();
  await tx.delete(s.session).where(eq(s.session.userId, userId));
  // Remove credentials at closure. The identity row and its provider subject
  // remain to prevent a fresh OAuth sign-in from undoing closure.
  await tx
    .update(s.account)
    .set({
      accessToken: null,
      refreshToken: null,
      idToken: null,
      password: null,
    })
    .where(eq(s.account.userId, userId));
  await tx
    .update(s.notificationOutbox)
    .set({
      status: "skipped",
      claimToken: null,
      finishedAt: new Date(),
      lastError: null,
    })
    .where(
      and(
        eq(s.notificationOutbox.recipientUserId, userId),
        inArray(s.notificationOutbox.status, ["pending", "sending"]),
      ),
    );
}
