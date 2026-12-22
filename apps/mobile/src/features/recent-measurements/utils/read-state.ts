import type { UseQueryResult } from "@tanstack/react-query";

/**
 * A read that failed and never succeeded goes back to "pending" while it is
 * tried again. It stays an error here until it succeeds, so that what a screen
 * shows for it does not come and go.
 */
export function readState({
  data,
  isLoading,
  isError,
  errorUpdateCount,
}: Pick<UseQueryResult, "data" | "isLoading" | "isError" | "errorUpdateCount">) {
  const hasOnlyFailed = data === undefined && errorUpdateCount > 0;
  return { isLoading: isLoading && !hasOnlyFailed, isError: isError || hasOnlyFailed };
}
