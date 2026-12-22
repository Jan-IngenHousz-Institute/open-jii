import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { isApiStatus } from "~/features/experiments/utils/api-error";
import { orpc } from "~/shared/api/orpc";

/**
 * 404 (unknown experiment) and 403 (one the caller may not read) are answers.
 * The retry rule and the screen's dead-end branch share this predicate, so a
 * fresh refusal outranks whatever the cache still holds.
 */
function isUnavailableError(error: unknown): boolean {
  return isApiStatus(error, 404, 403);
}

export function useExperimentAccess(id: string | undefined) {
  const { data, isLoading, isPaused, isSuccess, error, refetch, isRefetching } = useQuery(
    orpc.experiments.getExperimentAccess.queryOptions({
      input: { id: id ?? "" },
      enabled: !!id,
      retry: (failureCount, err) => !isUnavailableError(err) && failureCount < 3,
      meta: { suppressToast: true },
      networkMode: "offlineFirst",
      // Both default to false app-wide; without them a join code redeemed or a
      // request approved elsewhere never reaches this screen.
      refetchOnMount: true,
      refetchOnWindowFocus: true,
    }),
  );

  // Asking again clears the error when nothing is cached. The refusal stays
  // until the server gives access, so the saved listing does not flash up.
  const [refusedId, setRefusedId] = useState<string>();
  const isRefused = isUnavailableError(error) || (!!id && refusedId === id && !isSuccess);
  const nextRefusedId = isRefused ? id : undefined;
  if (refusedId !== nextRefusedId) setRefusedId(nextRefusedId);

  return {
    access: data,
    experiment: data?.experiment,
    membershipStatus: data?.membershipStatus,
    isLoading,
    isPaused,
    error,
    // TanStack keeps the last good `data` when a refetch fails, so callers must
    // check this before trusting `experiment`.
    isUnavailable: isRefused,
    refetch,
    isRefetching,
  };
}
