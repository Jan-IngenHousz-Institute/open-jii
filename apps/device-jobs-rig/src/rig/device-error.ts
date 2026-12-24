/** The codes AWS puts on a `/rejected` topic. */
export type DeviceErrorCode =
  | "InvalidTopic"
  | "InvalidJson"
  | "InvalidRequest"
  | "InvalidStateTransition"
  | "ResourceNotFound"
  | "TerminalStateReached"
  | "VersionMismatch";

/** Why a request a device made over MQTT is refused. */
export class DeviceError extends Error {
  constructor(
    readonly code: DeviceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DeviceError";
  }
}
