import { CacheModule as NestCacheModule } from "@nestjs/cache-manager";
import { Module } from "@nestjs/common";
import { Keyv } from "keyv";
import QuickLRU from "quick-lru";

/**
 * Shared cache module wrapping @nestjs/cache-manager.
 *
 * Currently uses the in-memory store.  To switch to Redis, swap the store
 * factory for a `cache-manager-redis-yet` one; no consumer code changes required.
 */
@Module({
  imports: [
    NestCacheModule.registerAsync({
      useFactory: () => ({
        ttl: 5 * 60 * 1000, // 5 minutes default TTL (ms)
        // A lapsed key stays until it is read again, so only a size bound lets go of keys nobody
        // reads any more. QuickLRU holds up to twice its maxSize, and can drop a key once maxSize
        // other keys have been written or read since it was last read. Values are held as given,
        // since parsing a large one on every hit blocks the event loop.
        stores: [
          new Keyv({
            store: new QuickLRU({ maxSize: 2_500 }),
            serialize: undefined,
            deserialize: undefined,
          }),
        ],
      }),
    }),
  ],
  exports: [NestCacheModule],
})
export class CacheModule {}
