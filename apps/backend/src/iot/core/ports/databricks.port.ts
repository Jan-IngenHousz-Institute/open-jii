import type { DeviceReads } from "./device-reads.port";

/** Injection token for the IoT Databricks port */
export const IOT_DATABRICKS_PORT = Symbol("IOT_DATABRICKS_PORT");

/**
 * Every pipeline-computed fact about a device. Live connectivity is not
 * here; it comes from AWS directly.
 */
export type DatabricksPort = DeviceReads;
