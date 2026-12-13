import { sql } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import { notificationOutbox as outbox } from "../../../../../db/schema.ts";

// Include retry backoff and active leases: neither makes overdue work delivered.
// No payload, recipient, channel, identifier or transport error enters metrics.
export async function readOutboxHealth(db: Database) {
  const [health] = await db.execute<{
    pendingCount: number;
    oldestPendingSeconds: number;
    recentFailedCount: number;
  }>(sql`
		select count(*) filter (where ${outbox.status} in ('pending', 'sending'))::int as "pendingCount",
			coalesce(greatest(0, extract(epoch from (statement_timestamp() -
				min(${outbox.createdAt}) filter (where ${outbox.status} in ('pending', 'sending'))))), 0)::float8 as "oldestPendingSeconds",
			count(*) filter (where ${outbox.status} = 'failed')::int as "recentFailedCount"
		from ${outbox}
		where ${outbox.status} in ('pending', 'sending')
			or (${outbox.status} = 'failed' and ${outbox.finishedAt} >= statement_timestamp() - interval '30 minutes')
	`);
  return health;
}
