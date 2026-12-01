import { shouldRetryQuery } from "@/util/query-retry";
import { useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { orpc } from "~/lib/orpc";

import type {
  ExperimentDataJoin,
  ExperimentDataColumn,
  ExperimentTableColumnsResponse,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { isDataJoinValid } from "@repo/api/transforms/joined-columns";

export interface ColumnMetadata {
  columns: ExperimentDataColumn[];
  isLoading: boolean;
  error: unknown;
}

const NO_COLUMNS: ExperimentDataColumn[] = [];

/**
 * How many more times columns are asked for while their answer names another schema revision than
 * the tables listing holds, as a server still on the previous release answers during a rolling
 * deploy. The client's retry delays space them out; the last answer is kept whatever it names.
 */
const RETRIES_FOR_LISTED_REVISION = 6;

/** An answer for another schema revision than the tables listing holds. */
class ColumnsNotYetCurrent extends Error {}

function isForListedRevisions(
  client: QueryClient,
  experimentId: string,
  answer: ExperimentTableColumnsResponse,
): boolean {
  const listing = client.getQueryData(
    orpc.experiments.getExperimentTables.queryKey({ input: { id: experimentId } }),
  );
  const listed = new Map(
    listing?.body.map(({ identifier, schemaRevision }): [string, string | null] => [
      identifier,
      schemaRevision,
    ]),
  );
  return Object.entries(answer.schemaRevisions ?? {}).every(
    ([table, revision]) => !listed.has(table) || listed.get(table) === revision,
  );
}

/**
 * The columns of a table, without its rows. Columns change only with the table's schema
 * revision, and the experiment's freshness poll refreshes them when it moves, so the answer
 * never goes stale on its own.
 */
export function useColumnMetadata(
  experimentId: string,
  tableName: string | undefined,
  join?: ExperimentDataJoin,
): ColumnMetadata {
  const validJoin = isDataJoinValid(join);
  const secondaryTableName = validJoin ? join?.tableName : undefined;
  const input = {
    id: experimentId,
    tableName: tableName ?? "",
    join: validJoin && join ? JSON.stringify(join) : undefined,
  };

  const { data, isLoading, error } = useQuery(
    orpc.experiments.getExperimentTableColumns.queryOptions({
      input,
      queryFn: async ({ client, queryKey, signal }) => {
        const answer = await orpc.experiments.getExperimentTableColumns.call(input, { signal });
        const failures = client.getQueryState(queryKey)?.fetchFailureCount ?? 0;
        const isLastTry = failures >= RETRIES_FOR_LISTED_REVISION;
        if (!isLastTry && !isForListedRevisions(client, experimentId, answer)) {
          throw new ColumnsNotYetCurrent();
        }
        return answer;
      },
      meta: { secondaryTableName },
      staleTime: Infinity,
      enabled: Boolean(tableName),
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: (failureCount, retryError) =>
        retryError instanceof ColumnsNotYetCurrent || shouldRetryQuery(failureCount, retryError),
    }),
  );

  return { columns: data?.columns ?? NO_COLUMNS, isLoading, error };
}
