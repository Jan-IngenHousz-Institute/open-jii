import { lte, sql } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
export async function cleanupExpiredAuth(db: Database, now = new Date()) {
  return db.transaction(async (tx) => {
    // Bound both expensive statements and lock contention. LOCAL settings
    // disappear on commit/rollback rather than changing the shared pool.
    await tx.execute(sql`set local statement_timeout = '30s'`);
    await tx.execute(sql`set local lock_timeout = '5s'`);
    // Aggregate in Postgres: even a large backlog returns only two counts.
    // DELETE row locks make concurrent tasks wait and recheck the predicate.
    const [sessions] = await tx.execute<{ count: number }>(sql`
			with expired as (
				delete from ${s.session} where ${s.session.expiresAt} <= ${now.toISOString()}
				returning 1
			) select count(*)::integer as count from expired
		`);
    const [verifications] = await tx.execute<{ count: number }>(sql`
			with expired as (
				delete from ${s.verification} where ${s.verification.expiresAt} <= ${now.toISOString()}
				returning 1
			) select count(*)::integer as count from expired
		`);

    await tx
      .delete(s.accountConnectionChallenges)
      .where(lte(s.accountConnectionChallenges.expiresAt, now));
    return { sessions: sessions.count, verifications: verifications.count };
  });
}
