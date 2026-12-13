import { sql } from "drizzle-orm";

import type { Database } from "../../../../db/client.server.ts";
import { cleanupExpiredAuth } from "../use-cases/cleanup-expired-auth/cleanup-expired-auth.server.ts";
/** Technical expiry plus aggregate decision monitoring only. Never executes a decision. */
export function cleanupRetentionMaintenance(db: Database, now = new Date()) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout='30s'`);
    await tx.execute(sql`set local lock_timeout='5s'`);
    const [deleted] = await tx.execute<{ count: number }>(sql`
   with batch as (select key from auth_rate_limits where expires_at < ${new Date(now.getTime() - 86400000).toISOString()} order by expires_at,key limit 500 for update skip locked),
   removed as (delete from auth_rate_limits r using batch b where r.key=b.key returning 1)
   select count(*)::integer as count from removed
  `);
    const [due] = await tx.execute<{
      reviews: number;
      deletions: number;
      overflow: boolean;
    }>(sql`select reviews,deletions,overflow from retention_due_summary`);
    return {
      rateBuckets: deleted.count,
      dueReviews: due.reviews,
      dueDeletions: due.deletions,
      dueOverflow: due.overflow,
    };
  });
}
export async function runPrivacyMaintenance(db: Database) {
  const auth = await cleanupExpiredAuth(db);
  const maintenance = await cleanupRetentionMaintenance(db);
  return { ...auth, ...maintenance };
}
