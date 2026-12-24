import { z } from "zod";

import type {
  DeviceAction,
  DeviceActionFailure,
  DeviceActionKind,
  DeviceActionResult,
  FlashWritten,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { zFlashAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";

/** The rows carry Dates; the controller's `formatDates` is what makes the wire shape. */
export type DeviceActionDto = Omit<DeviceAction, "startedAt" | "finishedAt"> & {
  startedAt: Date;
  finishedAt: Date | null;
};

/** What a stored row wrote, narrowed by its kind. */
export const zStoredDeviceActionWrite = z.discriminatedUnion("kind", [
  zFlashAction.pick({ kind: true, written: true }),
]);

export interface StartFlashDto {
  deviceId: string;
  performedBy: string;
  written: FlashWritten;
}

export interface FinishActionDto {
  outcome: DeviceActionResult;
  failure: DeviceActionFailure | null;
}

export interface DeviceActionPageQuery {
  kind?: DeviceActionKind;
  page: number;
  pageSize: number;
}
