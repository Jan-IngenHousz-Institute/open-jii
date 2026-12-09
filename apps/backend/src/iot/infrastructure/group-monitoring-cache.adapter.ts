import type { Result } from "../../common/utils/fp-utils";
import type { ThingConnectivity } from "../core/ports/aws.port";
import type {
  GroupMonitoringCache,
  GroupMonitoringFacts,
} from "../core/ports/group-monitoring-cache.port";
import { DeviceSnapshotCache } from "./device-snapshot-cache";

export class GroupMonitoringCacheAdapter implements GroupMonitoringCache {
  private readonly facts = new DeviceSnapshotCache<Result<GroupMonitoringFacts>>(
    (result) =>
      result.isSuccess() &&
      result.value.activity !== null &&
      result.value.throughput !== null &&
      result.value.dataByExperiment !== null &&
      result.value.firmware !== null &&
      result.value.events !== null,
  );

  private readonly connectivity = new DeviceSnapshotCache<Map<string, ThingConnectivity> | null>(
    (connectivity) => connectivity !== null,
  );

  getOrLoadFacts(
    key: string,
    load: () => Promise<Result<GroupMonitoringFacts>>,
    isShared: boolean,
  ) {
    return this.facts.getOrLoad(key, load, isShared);
  }

  // The fleet index is read outside any store deadline.
  getOrLoadConnectivity(key: string, load: () => Promise<Map<string, ThingConnectivity> | null>) {
    return this.connectivity.getOrLoad(key, load, true);
  }
}
