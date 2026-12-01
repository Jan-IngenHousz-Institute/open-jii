import { shouldRetryQuery } from "@/util/query-retry";
import { matchQuery, useQuery } from "@tanstack/react-query";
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
 * An answer for another schema revision than the listing's, as a server still on the previous
 * release gives during a rolling deploy, is asked again every 15 s six times, the last 90 s after
 * the first, then every five minutes while the page is visible.
 */
const ASK_AGAIN_MS = 15_000;
const ASKS_AGAIN = 6;
const ASK_LATER_MS = 5 * 60_000;

function isForAnotherRevision(
  answer: ExperimentTableColumnsResponse | undefined,
  listed: Record<string, string | null> | undefined,
): boolean {
  if (listed === undefined) {
    return false;
  }

  return Object.entries(answer?.schemaRevisions ?? {}).some(
    ([table, revision]) => table in listed && listed[table] !== revision,
  );
}

/**
 * The columns of a table, without its rows. Columns change only with the table's schema
 * revision, so the answer is kept under the revisions the experiment's tables listing holds, as
 * the page's other hooks keep it, and never goes stale on its own.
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
  const readKey = orpc.experiments.getExperimentTableColumns.queryKey({ input });

  const { data: schemaRevisions } = useQuery({
    ...orpc.experiments.getExperimentTables.queryOptions({ input: { id: experimentId } }),
    enabled: false,
    select: ({ body }) =>
      Object.fromEntries(
        body
          .filter(({ identifier }) => identifier === tableName || identifier === secondaryTableName)
          .map(({ identifier, schemaRevision }) => [identifier, schemaRevision]),
      ),
  });

  const { data, isLoading, error } = useQuery(
    orpc.experiments.getExperimentTableColumns.queryOptions({
      input,
      queryKey: [...readKey, { schemaRevisions }],
      // Another revision's columns stand in until this one's answer, never another read's.
      placeholderData: (previous, previousQuery) =>
        previousQuery && matchQuery({ queryKey: readKey }, previousQuery) ? previous : undefined,
      staleTime: Infinity,
      enabled: Boolean(tableName),
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchInterval: ({ state }) => {
        if (!isForAnotherRevision(state.data, schemaRevisions)) {
          return false;
        }

        const hasAsksLeft = state.dataUpdateCount <= ASKS_AGAIN;
        return hasAsksLeft ? ASK_AGAIN_MS : ASK_LATER_MS;
      },
      retry: shouldRetryQuery,
    }),
  );

  return { columns: data?.columns ?? NO_COLUMNS, isLoading, error };
}
