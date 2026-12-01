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
 * revision, so the answer is kept under the revisions the experiment's table list holds and never
 * goes stale on its own: a new revision is a new read, whatever read of the old one is under way.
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
  // The table list as other hooks fetched it; this one never fetches it.
  const { data: schemaRevisions } = useQuery({
    ...orpc.experiments.getExperimentTables.queryOptions({ input: { id: experimentId } }),
    enabled: false,
    select: (listing) =>
      listing.body
        .filter(({ identifier }) => identifier === tableName || identifier === secondaryTableName)
        .map(({ schemaRevision }) => schemaRevision),
  });

  const { data, isLoading, error } = useQuery(
    orpc.experiments.getExperimentTableColumns.queryOptions({
      input,
      queryKey: [
        ...orpc.experiments.getExperimentTableColumns.queryKey({ input }),
        { schemaRevisions },
      ],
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
