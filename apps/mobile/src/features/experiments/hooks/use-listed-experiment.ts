import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { lists } from "~/shared/api/list-queries";

import { listItems } from "@repo/api/shared/listing";

/**
 * One experiment out of the saved "related" list. That list is kept on the
 * phone and the page's own read is not, so this is what a person sees when they
 * open one of their experiments without a connection.
 */
export function useListedExperiment(id: string | undefined) {
  const { data } = useQuery(
    lists.experiments.listExperiments.queryOptions({
      input: { scope: "related" },
      enabled: !!id,
      networkMode: "offlineFirst",
      meta: { suppressToast: true },
    }),
  );

  return useMemo(() => listItems(data).find((e) => e.id === id), [data, id]);
}
