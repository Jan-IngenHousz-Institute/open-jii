import type { Result } from "../../../common/utils/fp-utils";
import type { ThingConnectivity } from "./aws.port";
import type {
  GroupExperimentRow,
  GroupFirmwareRow,
  GroupLifecycleEventRow,
  GroupThroughputRow,
} from "./device-reads.port";

export const GROUP_MONITORING_CACHE = Symbol("GROUP_MONITORING_CACHE");

/** A group's facts as one source read them; a fact that failed on the warehouse is null. */
export interface GroupMonitoringFacts {
  activity: Map<string, string | null> | null;
  throughput: GroupThroughputRow[] | null;
  dataByExperiment: GroupExperimentRow[] | null;
  firmware: GroupFirmwareRow[] | null;
  events: GroupLifecycleEventRow[] | null;
}

/** Keeps a load only when it is whole: every fact read, and the fleet index reached. */
export interface GroupMonitoringCache {
  /** `isShared` lets concurrent callers join the load; never for a load under a store deadline. */
  getOrLoadFacts(
    key: string,
    load: () => Promise<Result<GroupMonitoringFacts>>,
    isShared: boolean,
  ): Promise<Result<GroupMonitoringFacts>>;
  getOrLoadConnectivity(
    key: string,
    load: () => Promise<Map<string, ThingConnectivity> | null>,
  ): Promise<Map<string, ThingConnectivity> | null>;
}
