import type { Result } from "../../../common/utils/fp-utils";

export const DEVICE_MAINTENANCE_STEPS = Symbol("DEVICE_MAINTENANCE_STEPS");

export interface DeviceMaintenanceChange {
  /** What the change is for, as the log names it. A device id, for a change to a device. */
  subject: string;
  /** `false` when the change is no longer needed. */
  apply(): Promise<Result<boolean>>;
}

export interface DeviceMaintenanceStep {
  /** Names the step in the log and groups its failures in error tracking. */
  readonly name: string;
  /**
   * Everything the step would change now. Changes nothing itself, and finds nothing left to do
   * once its changes have been applied.
   */
  listChanges(): Promise<Result<DeviceMaintenanceChange[]>>;
}
