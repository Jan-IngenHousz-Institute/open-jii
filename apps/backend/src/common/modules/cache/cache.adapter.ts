import { Logger } from "@nestjs/common";
import type { Cache } from "cache-manager";

import type { CachePort as ExperimentCachePort } from "../../../experiments/core/ports/cache.port";
import type { CachePort as MacroCachePort } from "../../../macros/core/ports/cache.port";
import type { CachePort as MetricsCachePort } from "../../../metrics/core/ports/cache.port";
import { privateRead } from "../../utils/private-read";

export interface CacheNamespace {
  prefix: string;
  /** How long a value is served without asking the source again. */
  ttlMs: number;
  /**
   * How long past `ttlMs` a value stays servable while a fresh load runs
   * behind it. Unset means a value simply expires, as before.
   */
  staleMs?: number;
  /**
   * How long a value `isComplete` rejects is served without asking the source
   * again. Unset means `ttlMs`.
   */
  incompleteTtlMs?: number;
  /**
   * How long a caller with nothing to serve waits for a load before taking
   * `null`. The load keeps running and lands in the cache for the next one.
   * Unset means the caller waits for the load to finish.
   */
  waitMs?: number;
}

/** What a stale-capable namespace stores: the value and when it stops being fresh. */
interface Envelope<T> {
  value: T;
  freshUntil: number;
}

/**
 * Infrastructure adapter that implements the domain cache ports by delegating
 * to the NestJS cache-manager (in-memory / Redis).
 *
 * Owns key-prefixing, TTL, and the full read-through pattern so domain code
 * never touches cache primitives directly. Each domain registers its own
 * instance with its own key prefix and TTL via a factory provider.
 */
/**
 * One promise per key, so the map cannot carry each key's value type. What it
 * holds under a key is always that key's load, which every caller of the key
 * fetches the same way; nothing else writes to it.
 */
function sharedLoad<R>(running: Promise<unknown>): Promise<R> {
  return running as Promise<R>;
}

export class CacheAdapter implements MacroCachePort, MetricsCachePort, ExperimentCachePort {
  private readonly logger = new Logger(CacheAdapter.name);

  /** Loads already running, so a cold key costs one fetch rather than one per caller. */
  private readonly inFlight = new Map<string, Promise<unknown>>();

  /**
   * Bumped by `invalidate`, so a load that began before the invalidation can
   * tell its result is no longer wanted and leave the key empty.
   */
  private readonly generations = new Map<string, number>();

  constructor(
    private readonly cache: Cache,
    private readonly namespace: CacheNamespace,
  ) {}

  async tryCache<T>(
    key: string,
    fetchFn: () => Promise<T | null>,
    isComplete?: (value: T) => boolean,
  ): Promise<T | null> {
    const cacheKey = `${this.namespace.prefix}${key}`;

    const entry = await this.read<T>(cacheKey);
    if (entry !== null && entry.freshUntil > Date.now()) {
      return entry.value;
    }

    const isNewLoad = !this.inFlight.has(cacheKey);
    const load = this.startLoad(cacheKey, fetchFn, isComplete);

    // A caller served stale, or one that stops waiting, leaves nobody to observe a rejection.
    const isUnobserved = entry !== null || this.namespace.waitMs !== undefined;
    if (isNewLoad && isUnobserved) {
      load.catch((error: unknown) => {
        this.logger.warn({ msg: "Background cache load failed", cacheKey, error });
      });
    }

    // A stale value is served at once; the load refreshes it behind the reply.
    // Waiting here is what turned a slow source into an empty page.
    if (entry !== null) {
      return entry.value;
    }

    return this.awaitWithin(load, this.namespace.waitMs);
  }

  refresh<T>(key: string, fetchFn: () => Promise<T>): Promise<T> {
    return this.startLoad(`${this.namespace.prefix}${key}`, fetchFn);
  }

  /**
   * One load per key at a time, outliving the caller that started it. A read
   * behind a short TTL is otherwise repeated by every caller that arrives
   * while the first one runs, and abandoned when that caller stops waiting.
   */
  private startLoad<R>(
    cacheKey: string,
    fetchFn: () => Promise<R>,
    isComplete?: (value: NonNullable<R>) => boolean,
  ): Promise<R> {
    const running = this.inFlight.get(cacheKey);
    if (running !== undefined) {
      return sharedLoad<R>(running);
    }

    const generation = this.generations.get(cacheKey) ?? 0;
    const load = this.fetchAndStore(cacheKey, fetchFn, generation, isComplete).finally(() => {
      // An invalidation may have replaced this entry with a newer load.
      if (this.inFlight.get(cacheKey) === load) {
        this.inFlight.delete(cacheKey);
      }
    });
    this.inFlight.set(cacheKey, load);

    return load;
  }

  private async awaitWithin<T>(
    load: Promise<T | null>,
    waitMs: number | undefined,
  ): Promise<T | null> {
    if (waitMs === undefined) {
      return load;
    }

    let timer: NodeJS.Timeout | undefined;
    const gaveUp = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), waitMs);
    });

    try {
      return await Promise.race([load, gaveUp]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * A stale-capable namespace stores an envelope so freshness can outlive the
   * store's own expiry; every other namespace stores the bare value, which is
   * fresh for exactly as long as the store keeps it.
   */
  private async read<T>(cacheKey: string): Promise<Envelope<T> | null> {
    try {
      if (this.namespace.staleMs === undefined) {
        const value = (await this.cache.get<T>(cacheKey)) ?? null;
        return value === null ? null : { value, freshUntil: Number.POSITIVE_INFINITY };
      }

      return (await this.cache.get<Envelope<T>>(cacheKey)) ?? null;
    } catch (error) {
      this.logger.warn({ msg: "Cache read failed, treating as miss", cacheKey, error });
      return null;
    }
  }

  private async fetchAndStore<R>(
    cacheKey: string,
    fetchFn: () => Promise<R>,
    generation: number,
    isComplete: ((value: NonNullable<R>) => boolean) | undefined,
  ): Promise<R> {
    const value: R = await (privateRead.getStore() ? privateRead.run({}, fetchFn) : fetchFn());

    const mayStore =
      value !== null && value !== undefined && (await this.mayReplace(cacheKey, value, isComplete));

    // Invalidated while loading: the caller still gets the source's answer,
    // but the cache does not, or the invalidation would be undone. Read after
    // the last await, since an invalidation can land during any of them.
    const invalidated = (this.generations.get(cacheKey) ?? 0) !== generation;

    if (mayStore && !invalidated) {
      try {
        await this.store(cacheKey, value, isComplete);
      } catch (error) {
        this.logger.warn({ msg: "Cache write failed", cacheKey, error });
      }
    }

    return value;
  }

  /**
   * An incomplete value never displaces a complete one, which stays servable
   * until it expires while later reads load again.
   */
  private async mayReplace<T>(
    cacheKey: string,
    value: T,
    isComplete: ((value: T) => boolean) | undefined,
  ): Promise<boolean> {
    if (isComplete === undefined || isComplete(value)) {
      return true;
    }

    const held = await this.read<T>(cacheKey);
    return held === null || !isComplete(held.value);
  }

  private async store<T>(
    cacheKey: string,
    value: T,
    isComplete: ((value: T) => boolean) | undefined,
  ): Promise<void> {
    const { ttlMs, staleMs, incompleteTtlMs } = this.namespace;
    const isIncomplete = isComplete !== undefined && !isComplete(value);
    const freshMs = isIncomplete ? (incompleteTtlMs ?? ttlMs) : ttlMs;

    if (staleMs === undefined) {
      await this.cache.set(cacheKey, value, freshMs);
      return;
    }

    const envelope: Envelope<T> = { value, freshUntil: Date.now() + freshMs };
    await this.cache.set(cacheKey, envelope, ttlMs + staleMs);
  }

  async tryCacheMany<T>(
    keys: string[],
    fetchFn: (missedKeys: string[]) => Promise<Map<string, T>>,
  ): Promise<Map<string, T>> {
    const result = new Map<string, T>();
    const missedKeys: string[] = [];

    for (const key of keys) {
      try {
        const cached = await this.cache.get<T>(`${this.namespace.prefix}${key}`);
        if (cached !== undefined && cached !== null) {
          result.set(key, cached);
          continue;
        }
      } catch (error) {
        this.logger.warn({ msg: "Cache read failed, treating as miss", key, error });
      }
      missedKeys.push(key);
    }

    if (missedKeys.length > 0) {
      const fetched = await fetchFn(missedKeys);

      for (const [key, value] of fetched) {
        result.set(key, value);
        try {
          await this.cache.set(`${this.namespace.prefix}${key}`, value, this.namespace.ttlMs);
        } catch (error) {
          this.logger.warn({ msg: "Cache write failed", key, error });
        }
      }
    }

    return result;
  }

  async invalidate(key: string): Promise<void> {
    const cacheKey = `${this.namespace.prefix}${key}`;
    this.generations.set(cacheKey, (this.generations.get(cacheKey) ?? 0) + 1);
    // The next caller starts its own load rather than joining one whose
    // result will not be kept.
    this.inFlight.delete(cacheKey);

    try {
      await this.cache.del(cacheKey);
    } catch (error) {
      this.logger.warn({ msg: "Cache invalidation failed", key, error });
    }
  }
}
