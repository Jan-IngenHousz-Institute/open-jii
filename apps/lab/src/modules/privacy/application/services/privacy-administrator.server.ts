import { eq, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
// Call only after the domain lock, before any person or case reads.
export async function assertPrivacyAdministrator(tx: Transaction, operatorId: string) {
  const [operator] = await tx.select().from(s.user).where(eq(s.user.id, operatorId)).for("update");
  const [closed] = await tx
    .select()
    .from(s.accountClosures)
    .where(eq(s.accountClosures.userId, operatorId));
  if (
    !operator ||
    closed ||
    operator.banned ||
    operator.accessStatus !== "approved" ||
    !operator.role?.split(",").includes("admin")
  )
    throw new Error("A current administrator is required");
  return operator;
}

// The same custody lock as domainTransaction, with limits set before waiting.
export function boundedPrivacyTransaction<T>(db: Database, work: (tx: Transaction) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout='30s'`);
    await tx.execute(sql`set local lock_timeout='5s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(742013)`);
    return work(tx);
  });
}
