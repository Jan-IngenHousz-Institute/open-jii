import type { DevicePower } from "@repo/api/domains/iot/device-power.schema";

import type { Result } from "../../../common/utils/fp-utils";
import type { DeviceReads } from "./device-reads.port";

/** Injection token for the IoT Databricks port */
export const IOT_DATABRICKS_PORT = Symbol("IOT_DATABRICKS_PORT");

/**
 * Every pipeline-computed fact about a device. Live connectivity is not
 * here; it comes from AWS directly.
 */
export interface DatabricksPort extends DeviceReads {
  getDevicePower(
    thingName: string,
    experimentIds: string[],
    from: string,
    to: string,
    deadlineAt: number,
  ): Promise<Result<DevicePower>>;
}
