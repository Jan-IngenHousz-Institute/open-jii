import { z } from "zod";

import type {
  CredentialsWritten,
  DeviceAction,
  DeviceActionFailure,
  DeviceActionKind,
  DeviceActionResult,
  FlashWritten,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import {
  zCredentialsAction,
  zFlashAction,
  zFlashWritten,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";

/** The fields every kind shares, with Dates; the controller's `formatDates` makes the wire shape. */
export type DeviceActionRecordDto = Omit<
  DeviceAction,
  "kind" | "written" | "startedAt" | "finishedAt"
> & {
  startedAt: Date;
  finishedAt: Date | null;
};

export const zFlashWrite = zFlashAction.pick({ kind: true, written: true });

export const zCredentialsWrite = zCredentialsAction.pick({ kind: true, written: true });

/** What a stored row wrote, narrowed by its kind. */
export const zStoredDeviceActionWrite = z.discriminatedUnion("kind", [
  zFlashWrite,
  zCredentialsWrite,
]);

export type StoredDeviceActionWrite = z.infer<typeof zStoredDeviceActionWrite>;

const zFlashSummary = zFlashAction.pick({ kind: true }).extend({
  written: zFlashWritten.pick({ version: true }),
});

/** What a list of a group's devices names of a stored write: the version a flash wrote. */
export const zStoredDeviceActionSummary = z.discriminatedUnion("kind", [
  zFlashSummary,
  zCredentialsAction.pick({ kind: true }),
]);

export type LatestDeviceActionDto = Pick<
  DeviceActionRecordDto,
  "deviceId" | "outcome" | "failure" | "startedAt"
> &
  z.infer<typeof zStoredDeviceActionSummary>;

export type DeviceActionDto = DeviceActionRecordDto & StoredDeviceActionWrite;

export type FlashActionDto = DeviceActionRecordDto & z.infer<typeof zFlashWrite>;

export type CredentialsActionDto = DeviceActionRecordDto & z.infer<typeof zCredentialsWrite>;

export interface StartFlashDto {
  deviceId: string;
  performedBy: string;
  written: FlashWritten;
}

export interface StartCredentialsWriteDto {
  deviceId: string;
  performedBy: string;
  written: CredentialsWritten;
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
