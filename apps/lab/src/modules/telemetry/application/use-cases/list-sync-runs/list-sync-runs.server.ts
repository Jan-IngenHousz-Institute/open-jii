import type { Database } from "../../../../../db/client.server";
import { listRecentSyncRuns } from "../../../infrastructure/repositories/sync-runs.repository.server";

export function listSyncRuns(db: Database) {
	return listRecentSyncRuns(db);
}
