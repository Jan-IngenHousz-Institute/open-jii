import type { JobExecutionState } from "./job-execution.ts";

/** The codes AWS puts on a `/rejected` topic, as far as the rig has a reason to. */
export type DeviceErrorCode =
  | "InvalidTopic"
  | "InvalidJson"
  | "InvalidRequest"
  | "InvalidStateTransition"
  | "ResourceNotFound"
  | "VersionMismatch";

/** Why a request a device made over MQTT is refused. */
export class DeviceError extends Error {
  constructor(
    readonly code: DeviceErrorCode,
    message: string,
    /** AWS sends the execution's state along when that is what the request got wrong. */
    readonly executionState?: JobExecutionState,
  ) {
    super(message);
    this.name = "DeviceError";
  }
}
