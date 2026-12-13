import { desc } from "drizzle-orm";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";

export function listRecentSyncRuns(db: Database) {
	return db
		.select()
		.from(s.syncRuns)
		.orderBy(desc(s.syncRuns.startedAt))
		.limit(100);
}
