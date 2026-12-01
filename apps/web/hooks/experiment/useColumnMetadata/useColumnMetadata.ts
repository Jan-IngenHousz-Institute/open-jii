import { shouldRetryQuery } from "@/util/query-retry";
import { useQuery } from "@tanstack/react-query";
import { orpc } from "~/lib/orpc";

import type {
  ExperimentDataJoin,
  ExperimentDataColumn,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { isDataJoinValid } from "@repo/api/transforms/joined-columns";

import { useHeldTableVersions } from "../useHeldTableVersions/useHeldTableVersions";

export interface ColumnMetadata {
  columns: ExperimentDataColumn[];
  isLoading: boolean;
  error: unknown;
}

const NO_COLUMNS: ExperimentDataColumn[] = [];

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
  const versionsOf = useHeldTableVersions(experimentId);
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
      queryFn: ({ signal }) =>
        orpc.experiments.getExperimentTableColumns.call(
          { ...input, versions: versionsOf([tableName, secondaryTableName]) },
          { signal },
        ),
      meta: { secondaryTableName },
      staleTime: Infinity,
      enabled: Boolean(tableName),
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: shouldRetryQuery,
    }),
  );

  return { columns: data?.columns ?? NO_COLUMNS, isLoading, error };
}
