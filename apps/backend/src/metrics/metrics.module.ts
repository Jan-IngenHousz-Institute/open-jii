import { Module } from "@nestjs/common";
import { createCache } from "cache-manager";
import type { Cache } from "cache-manager";
import { Keyv } from "keyv";
import QuickLRU from "quick-lru";

import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { CacheAdapter } from "../common/modules/cache/cache.adapter";
import { DatabricksAdapter } from "../common/modules/databricks/databricks.adapter";
import { DatabricksModule } from "../common/modules/databricks/databricks.module";
import { ServingStoreAdapter } from "../common/modules/serving-store/serving-store.adapter";
import { ServingStoreModule } from "../common/modules/serving-store/serving-store.module";
import { ResourceMetricsService } from "./application/resource-metrics.service";
import { MetricsDataSourceService } from "./application/services/metrics-data-source.service";
import { MetricsStoreReadsService } from "./application/services/metrics-store-reads.service";
import { GetPublicMetricsUseCase } from "./application/use-cases/get-public-metrics/get-public-metrics";
import { GetResourceMetricsUseCase } from "./application/use-cases/get-resource-metrics/get-resource-metrics";
import { GetScopedMetricsUseCase } from "./application/use-cases/get-scoped-metrics/get-scoped-metrics";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { CACHE_PORT, CACHE_STORE, EXPERIMENT_ACTIVITY_CACHE_PORT } from "./core/ports/cache.port";
import { METRICS_DATABRICKS_PORT } from "./core/ports/databricks.port";
import { METRICS_SERVING_STORE_PORT } from "./core/ports/serving-store.port";
import { MetricsRepository } from "./core/repositories/metrics.repository";
import { MetricsController } from "./presentation/metrics.controller";
import { ResourceMetricsController } from "./presentation/resource-metrics.controller";
import { ScopedMetricsController } from "./presentation/scoped-metrics.controller";

@Module({
  imports: [DatabricksModule, ServingStoreModule, AnalyticsModule],
  controllers: [MetricsController, ScopedMetricsController, ResourceMetricsController],
  providers: [
    MetricsRepository,
    MetricsDataSourceService,
    MetricsStoreReadsService,
    GetPublicMetricsUseCase,
    GetScopedMetricsUseCase,
    GetResourceMetricsUseCase,
    ResourceMetricsService,
    {
      provide: METRICS_DATABRICKS_PORT,
      useExisting: DatabricksAdapter,
    },
    {
      provide: METRICS_SERVING_STORE_PORT,
      useExisting: ServingStoreAdapter,
    },
    {
      provide: ANALYTICS_PORT,
      useExisting: AnalyticsAdapter,
    },
    {
      provide: CACHE_STORE,
      // Apart from the shared cache, where other keys written or read would push a platform figure
      // out. It holds one key per source and figure, far below its bound, and keeps the snapshots
      // as given, since parsing the largest on every hit blocks the event loop.
      useFactory: () =>
        createCache({
          stores: [
            new Keyv({
              store: new QuickLRU({ maxSize: 50 }),
              serialize: undefined,
              deserialize: undefined,
            }),
          ],
        }),
    },
    {
      provide: CACHE_PORT,
      // Public figures may be an hour old: every load asks the source, which can
      // mean waking the warehouse, and nobody reading them needs them fresher.
      useFactory: (cache: Cache) =>
        // A cold warehouse answers in tens of seconds and stops again between
        // refreshes, so a figure stays servable for hours while the next load
        // runs behind it, and a caller with nothing yet waits a few seconds
        // rather than for the warehouse. A partial snapshot is asked for again
        // within minutes, as what it lacks is usually a blip or a view the
        // refresh has not reached yet.
        new CacheAdapter(cache, {
          prefix: "metrics:",
          ttlMs: 60 * 60 * 1000,
          staleMs: 6 * 60 * 60 * 1000,
          incompleteTtlMs: 5 * 60 * 1000,
          waitMs: 4000,
        }),
      inject: [CACHE_STORE],
    },
    {
      provide: EXPERIMENT_ACTIVITY_CACHE_PORT,
      // The store counts a large experiment in seconds, so a first open waits for the count rather
      // than answering empty after the platform figures' wait. Kept apart from the platform
      // figures, whose store is sized for one key per source and figure; this store keeps at most
      // a thousand, dropping the least recently asked.
      useFactory: () =>
        new CacheAdapter(
          createCache({ stores: [new Keyv({ store: new QuickLRU({ maxSize: 500 }) })] }),
          { prefix: "metrics-experiment:", ttlMs: 60 * 60 * 1000 },
        ),
    },
  ],
  exports: [ResourceMetricsService],
})
export class MetricsModule {}
