import { eq } from "drizzle-orm";

import { domainTransaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { TERMS_VERSION } from "../../core/models/terms-version.ts";

export async function acceptTerms(db: Database, userId: string, version: string) {
  if (version !== TERMS_VERSION)
    throw new Error("The terms have changed. Reload this page before accepting.");
  return domainTransaction(db, async (tx) => {
    const [closed] = await tx
      .select()
      .from(s.accountClosures)
      .where(eq(s.accountClosures.userId, userId));
    if (closed) throw new Error("This account is closed");
    const [accepted] = await tx
      .insert(s.termsAcceptances)
      .values({ userId, version })
      .onConflictDoNothing()
      .returning();
    if (accepted)
      await tx.insert(s.events).values({
        actor: userId,
        kind: "terms_accepted",
        payload: { userId, version },
      });
    return { ok: true };
  });
}
