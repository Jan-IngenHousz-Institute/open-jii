/** What a screen needs to know of each answer it cannot do without. */
export interface ScreenRead {
  data: unknown;
  isError: boolean;
  isPaused: boolean;
  refetch: () => Promise<unknown>;
}

/**
 * A screen shows what it holds, however the last request for it went, so only an answer that
 * never came keeps it from showing. A read waiting for a connection is neither loading nor failed.
 */
export function screenReads(reads: readonly ScreenRead[]) {
  const missing = reads.filter((read) => read.data === undefined);
  const failed = missing.filter((read) => read.isError);
  const isError = failed.length > 0;

  function retry() {
    failed.forEach((read) => void read.refetch());
  }

  return {
    isLoading: missing.length > 0,
    isError,
    isOffline: !isError && missing.some((read) => read.isPaused),
    retry,
  };
}
