import { Inject, Injectable, Logger } from "@nestjs/common";

import { FEATURE_FLAGS } from "@repo/analytics";
import type { FlagUser } from "@repo/analytics";

import { AppError, failure } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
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

  // A device page's store reads take milliseconds, while a hung store fails a read only at the
  // client's 35 s timeout. A request gives the store this long, its readiness check included.
  private static readonly STORE_DEADLINE_MS = 5_000;

  constructor(
    @Inject(ANALYTICS_PORT) private readonly analyticsPort: AnalyticsPort,
    @Inject(IOT_SERVING_STORE_PORT) private readonly servingStore: ServingStorePort,
    @Inject(IOT_DATABRICKS_PORT) private readonly databricksPort: DatabricksPort,
  ) {}

  /** The store once its flag is on, except where there is no store, such as DR. */
  async sourceFor(user: FlagUser): Promise<DeviceDataSource> {
    if (!this.servingStore.isConfigured()) {
      return "warehouse";
    }

    const isStoreRead = await this.analyticsPort.isFeatureFlagEnabled(
      FEATURE_FLAGS.STORE_EXPERIMENT_READS,
      user,
    );
    return isStoreRead ? "store" : "warehouse";
  }

  /**
   * Runs one request's reads on its source. The store answers only once a reload has written its
   * device events. When it has not, fails a read, or is still reading at the deadline, its reads are
   * cancelled and the whole request is read again from the warehouse, so one response never mixes
   * the two: the store counts a capture once even when it arrived twice. Each request decides on its
   * own. Any other failure is returned as it is.
   */
  async readFrom<T>(
    source: DeviceDataSource,
    read: (source: DeviceDataSource) => Promise<Result<T>>,
  ): Promise<Result<T>> {
    if (source === "warehouse") {
      return read("warehouse");
    }

    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), DeviceDataSourceService.STORE_DEADLINE_MS);
    const overdue = new Promise<"overdue">((resolve) => {
      deadline.signal.addEventListener("abort", () => resolve("overdue"));
    });
    let answer: Result<T> | "not loaded" | "overdue";
    try {
      answer = await Promise.race([
        this.servingStore.readUntil(deadline.signal, () => this.readStore(read)),
        overdue,
      ]);
    } finally {
      clearTimeout(timer);
      // Stops the store reads still running, such as a slower sibling of a failed one.
      deadline.abort();
    }

    if (answer === "not loaded") {
      return read("warehouse");
    }
    if (answer === "overdue") {
      this.logger.warn({
        msg: "Store read overdue; answering the device page from the warehouse",
        operation: "readFrom",
        deadlineMs: DeviceDataSourceService.STORE_DEADLINE_MS,
      });
      return read("warehouse");
    }
    if (answer.isSuccess() || !this.servingStore.isStoreFailure(answer.error)) {
      return answer;
    }

    this.logger.warn({
      msg: "Store read failed; answering the device page from the warehouse",
      operation: "readFrom",
      errorCode: answer.error.code,
    });
    return read("warehouse");
  }

  /**
   * A request's reads once all have settled, or sooner the first failure among them the store did
   * not cause, such as Postgres's, which the request returns without waiting on slower reads.
   */
  allOrNonStoreFailure<T extends readonly Promise<Result<unknown>>[] | []>(
    reads: T,
  ): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> } | AppError> {
    const nonStoreFailure = new Promise<AppError>((resolve) => {
      for (const pending of reads) {
        void pending.then(
          (result) => {
            if (result.isFailure() && !this.servingStore.isStoreFailure(result.error)) {
              resolve(result.error);
            }
          },
          () => undefined,
        );
      }
    });
    return Promise.race([nonStoreFailure, Promise.all(reads)]);
  }

  readsFor(source: DeviceDataSource): DeviceReads {
    return source === "store" ? this.servingStore : this.databricksPort;
  }

  private async readStore<T>(
    read: (source: DeviceDataSource) => Promise<Result<T>>,
  ): Promise<Result<T> | "not loaded"> {
    const loaded = await this.servingStore.hasDeviceEventsLoaded();
    if (loaded.isFailure()) {
      return failure(loaded.error);
    }
    return loaded.value ? read("store") : "not loaded";
  }
}
