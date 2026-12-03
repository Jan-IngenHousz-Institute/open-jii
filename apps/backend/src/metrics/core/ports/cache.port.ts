export const CACHE_PORT = Symbol("METRICS_CACHE_PORT");

/** For an experiment's own figures, which the use case recounts by their age and the store's mark. */
export const EXPERIMENT_ACTIVITY_CACHE_PORT = Symbol("METRICS_EXPERIMENT_ACTIVITY_CACHE_PORT");

export abstract class CachePort {
  /**
   * Read-through cache for a single key.
   * Returns cached value on hit; on miss calls `fetchFn`,
   * stores non-null results, and returns them. A result `isComplete` rejects
   * is returned but never replaces a cached value it accepts.
   */
  abstract tryCache<T>(
    key: string,
    fetchFn: () => Promise<T | null>,
    isComplete?: (value: T) => boolean,
  ): Promise<T | null>;

  /** Loads the key whatever it holds, joining a load already running, and stores the result. */
  abstract refresh<T>(key: string, fetchFn: () => Promise<T>): Promise<T>;

  /** Invalidate a single cached entry. */
  abstract invalidate(key: string): Promise<void>;
}
