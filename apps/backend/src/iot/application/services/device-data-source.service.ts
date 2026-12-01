import { Inject, Injectable, Logger } from "@nestjs/common";

import { FEATURE_FLAGS } from "@repo/analytics";
import type { FlagUser } from "@repo/analytics";

import { ErrorCodes } from "../../../common/utils/error-codes";
import type { AppError, Result } from "../../../common/utils/fp-utils";
import type { DeviceDataSource } from "../../core/models/device-data.model";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";
import { IOT_DATABRICKS_PORT } from "../../core/ports/databricks.port";
import type { DatabricksPort } from "../../core/ports/databricks.port";
import type { DeviceReads } from "../../core/ports/device-reads.port";
import { IOT_SERVING_STORE_PORT } from "../../core/ports/serving-store.port";
import type { ServingStorePort } from "../../core/ports/serving-store.port";

@Injectable()
export class DeviceDataSourceService {
  private readonly logger = new Logger(DeviceDataSourceService.name);

  // A hanging store makes each read wait out the client's timeout. After a failed read, requests
  // go to the warehouse for this long without asking the store. Those already on the store, and
  // the first after each pause, still wait.
  private static readonly STORE_PAUSE_MS = 10_000;
  // One page's size says nothing about the store, so its refusal falls back without a pause.
  private static readonly PAGE_REFUSALS: ReadonlySet<string> = new Set([ErrorCodes.PAGE_TOO_LARGE]);

  private storePausedUntil = 0;

  constructor(
    @Inject(ANALYTICS_PORT) private readonly analyticsPort: AnalyticsPort,
    @Inject(IOT_SERVING_STORE_PORT) private readonly servingStore: ServingStorePort,
    @Inject(IOT_DATABRICKS_PORT) private readonly databricksPort: DatabricksPort,
  ) {}

  /**
   * The store once its flag is on and a reload has written its device events, except where there is
   * no store, such as DR. A store that cannot say, or that has just failed a read, leaves the pages
   * on the warehouse.
   */
  async sourceFor(user: FlagUser): Promise<DeviceDataSource> {
    if (!this.servingStore.isConfigured()) {
      return "warehouse";
    }

    if (this.isStorePaused()) {
      return "warehouse";
    }

    const isStoreRead = await this.analyticsPort.isFeatureFlagEnabled(
      FEATURE_FLAGS.STORE_EXPERIMENT_READS,
      user,
    );
    if (!isStoreRead) {
      return "warehouse";
    }

    const loaded = await this.servingStore.hasDeviceEventsLoaded();
    const isStoreReady = loaded.isSuccess() && loaded.value;
    return isStoreReady ? "store" : "warehouse";
  }

  /**
   * Runs one request's reads on its source. When the store fails one, the whole request is read
   * again from the warehouse, so a page's figures never mix the two: the store counts a capture
   * once even when it arrived twice. Any other failure in the request is returned as it is.
   */
  async readFrom<T>(
    source: DeviceDataSource,
    read: (source: DeviceDataSource) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    // The store may have paused while this request chose its source and found its device.
    const isStoreRead = source === "store" && !this.isStorePaused();
    if (!isStoreRead) {
      return read("warehouse");
    }

    const result = await read("store");
    if (result.isSuccess()) {
      return result;
    }

    const hasStoreFailed = this.servingStore.isStoreFailure(result.error);
    if (!hasStoreFailed) {
      return result;
    }

    const isPageRefusal = DeviceDataSourceService.PAGE_REFUSALS.has(result.error.code);
    if (!isPageRefusal) {
      this.pauseStore();
    }

    this.logger.warn({
      msg: "Store read failed; answering the device page from the warehouse",
      operation: "readFrom",
      errorCode: result.error.code,
    });
    return read("warehouse");
  }

  /**
   * Of a request's reads, the first failure the store did not cause, such as Postgres's. The request
   * returns it rather than a store failure beside it, which would read it again from the warehouse.
   */
  nonStoreFailure(results: Result<unknown>[]): AppError | undefined {
    return results
      .flatMap((result) => (result.isFailure() ? [result.error] : []))
      .find((error) => !this.servingStore.isStoreFailure(error));
  }

  readsFor(source: DeviceDataSource): DeviceReads {
    return source === "store" ? this.servingStore : this.databricksPort;
  }

  private isStorePaused(): boolean {
    return Date.now() < this.storePausedUntil;
  }

  private pauseStore(): void {
    this.storePausedUntil = Date.now() + DeviceDataSourceService.STORE_PAUSE_MS;
  }
}
