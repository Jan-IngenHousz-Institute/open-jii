import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import type { ExperimentTableHeldVersion } from "@repo/api/domains/experiment/data/experiment-data.schema";

/**
 * The versions the experiment's table list holds for the tables a read names, for the read to
 * send. Asked as the read starts rather than as it renders, so a refresh after a change event
 * sends that change's version and whichever backend server answers catches up to it, while the
 * version stays out of the query key. Only a list the serving store answered gives any.
 */
export function useHeldTableVersions(experimentId: string) {
  const queryClient = useQueryClient();

  return useCallback(
    (tableNames: (string | undefined)[]): string | undefined => {
      const listing = queryClient.getQueryData(
        orpc.experiments.getExperimentTables.queryKey({ input: { id: experimentId } }),
      );
      const isStoreListing = listing?.headers["x-data-source"] === "store";
      if (!isStoreListing) {
        return undefined;
      }

      const versions: ExperimentTableHeldVersion[] = listing.body
        .filter(({ identifier }) => tableNames.includes(identifier))
        .map(({ identifier, totalRows, latestRowAt, schemaRevision, contentRevision }) => ({
          identifier,
          totalRows,
          latestRowAt,
          schemaRevision,
          contentRevision,
        }));
      return versions.length > 0 ? JSON.stringify(versions) : undefined;
    },
    [queryClient, experimentId],
  );
}
