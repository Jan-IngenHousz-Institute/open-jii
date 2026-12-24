/** What a screen needs to know of each answer it cannot do without. */
export interface ScreenRead {
  data: unknown;
  isError: boolean;
  isPaused: boolean;
}

/**
 * A screen shows what it holds, however the last request for it went, so only an answer that
 * never came keeps it from showing. A read waiting for a connection is neither loading nor failed.
 */
export function screenReads(reads: readonly ScreenRead[]) {
  const missing = reads.filter((read) => read.data === undefined);
  const isError = missing.some((read) => read.isError);
  return {
    isLoading: missing.length > 0,
    isError,
    isOffline: !isError && missing.some((read) => read.isPaused),
  };
}
