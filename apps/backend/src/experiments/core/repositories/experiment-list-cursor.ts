import { STALE_LIST_CURSOR, staleListCursorError } from "@repo/api/shared/errors";
import { and, eq, experiments, or, sql } from "@repo/database";
import type {
  DatabaseInstance,
  experimentDashboards,
  experimentVisualizations,
} from "@repo/database";

import { AppError } from "../../../common/utils/fp-utils";
import { searchableExperimentCondition } from "./experiment-search-scope";

type ListTable = typeof experimentVisualizations | typeof experimentDashboards;

export function afterExperimentItem(
  database: DatabaseInstance,
  table: ListTable,
  experimentId: string,
  afterId?: string,
) {
  if (!afterId) return undefined;
  // Keep the timestamp in Postgres. Passing it through Date loses microseconds.
  const anchor = database
    .select({ createdAt: table.createdAt, id: table.id })
    .from(table)
    .where(and(eq(table.experimentId, experimentId), eq(table.id, afterId)));
  return sql`(${table.createdAt}, ${table.id}) < ${anchor}`;
}

// Only an empty continuation needs this check. A cursor from another readable
// experiment still yields no matches. Never reveal whether a private ID exists.
export async function checkEmptyContinuation(
  database: DatabaseInstance,
  table: ListTable,
  experimentId: string,
  afterId: string,
  userId?: string,
) {
  const anchors = await database
    .select({ id: table.id })
    .from(table)
    .innerJoin(experiments, eq(experiments.id, table.experimentId))
    .where(
      and(
        eq(table.id, afterId),
        or(
          eq(table.experimentId, experimentId),
          userId ? searchableExperimentCondition(database, userId) : undefined,
        ),
      ),
    );
  if (anchors.length === 0) {
    throw AppError.conflict(staleListCursorError.CONFLICT.message, STALE_LIST_CURSOR);
  }
}
