import { createCache } from "cache-manager";
import type { Cache } from "cache-manager";
import { Keyv } from "keyv";
import QuickLRU from "quick-lru";

/** The ROR client's own store, apart from the shared cache, so text people type cannot crowd out other features' entries. */
export const ROR_CACHE = Symbol("ROR_CACHE");

// QuickLRU holds up to twice its bound, so ROR keeps at most about 1,000 entries: some 90
// searches, each its answer plus up to ten record copies.
export const ROR_CACHE_MAX_SIZE = 500;

export function createRorCache(): Cache {
  return createCache({
    stores: [
      new Keyv({
        store: new QuickLRU({ maxSize: ROR_CACHE_MAX_SIZE }),
        serialize: undefined,
        deserialize: undefined,
      }),
    ],
  });
}
