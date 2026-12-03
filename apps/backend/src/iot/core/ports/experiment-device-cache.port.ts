import type { Result } from "../../../common/utils/fp-utils";
import type { ExperimentDeviceStatsRow, ExperimentPublisherRow } from "./device-reads.port";

export const EXPERIMENT_DEVICE_CACHE = Symbol("EXPERIMENT_DEVICE_CACHE");

export interface ExperimentDeviceFacts {
  window: { from: string; to: string };
  publishers: ExperimentPublisherRow[] | null;
  stats: ExperimentDeviceStatsRow[] | null;
}

export interface ExperimentDeviceCache {
  /** `isShared` lets concurrent callers join the load; never for a load under a store deadline. */
  getOrLoad(
    key: string,
    load: () => Promise<Result<ExperimentDeviceFacts>>,
    isShared: boolean,
  ): Promise<Result<ExperimentDeviceFacts>>;
}
