import { desc } from "drizzle-orm";
import type { Database } from "../../../../db/client.server";
import * as s from "../../../../db/schema";

export function listRecentSyncRuns(db: Database) {
	return db
		.select()
		.from(s.syncRuns)
		.orderBy(desc(s.syncRuns.startedAt))
		.limit(100);
}
