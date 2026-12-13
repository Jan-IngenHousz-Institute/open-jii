import type { Database } from "../../../../../db/client.server.ts";
import { listRecentSyncRuns } from "../../../infrastructure/repositories/sync-runs.repository.server.ts";

export function listSyncRuns(db: Database) {
  return listRecentSyncRuns(db);
}
