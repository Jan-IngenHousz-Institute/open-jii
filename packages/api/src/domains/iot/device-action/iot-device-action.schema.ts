import { z } from "zod";

import { REASON_CODES, zReasonCode } from "../../../shared/errors.ts";
import { zPaginated, zPaginationQuery } from "../../../shared/listing.ts";
import { zReportedFirmwareVersion } from "../calibration/iot-calibration.schema.ts";
import { zIotDevicePathParam } from "../iot.schema.ts";

export const zDeviceActionKind = z.enum(["flash", "credentials", "configuration", "check"]);

/** A cable at a bench, or a job over the air. */
export const zDeviceActionChannel = z.enum(["bench", "air"]);

export const zDeviceActionOutcome = z.enum(["started", "succeeded", "failed"]);

export const zDeviceActionResult = zDeviceActionOutcome.exclude(["started"]);

/**
 * The release a flash writes. A release candidate can ship the image of the stable release it
 * leads to, so the manifest's version, which the restarted unit reports, is kept beside the tag.
 */
export const zFlashWritten = z.object({
  tag: z.string().trim().min(1).max(64).describe("Release tag, e.g. v1.4.0-rc.3"),
  version: zReportedFirmwareVersion.describe("The version the release's manifest names"),
});

/** Long enough for any line a unit's firmware prints. */
export const MAX_DEVICE_MESSAGE_LENGTH = 2000;

/**
 * A failure as the record keeps and lists it. A row outlives today's values for its code, so
 * only the code is checked: the values a code declares are checked when a failure is reported.
 */
export const zDeviceActionFailure = z.object({
  step: z.string().describe("The step the action stopped at"),
  code: zReasonCode,
  values: z.record(z.string(), z.unknown()),
  deviceMessage: z.string().optional().describe("What the unit printed, as it printed it"),
});

export const zReportedDeviceActionFailure = zDeviceActionFailure
  .extend({
    step: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,63}$/)
      .describe("The step the action stopped at"),
    deviceMessage: z
      .string()
      .max(MAX_DEVICE_MESSAGE_LENGTH)
      .optional()
      .describe("What the unit printed, as it printed it"),
  })
  // Strict here only: the shared code schemas strip an unknown key, which would be stored.
  .refine((failure) => REASON_CODES[failure.code].strict().safeParse(failure.values).success, {
    message: "The values must be the ones the reason code declares",
    path: ["values"],
  });

const zDeviceActionRecord = z.object({
  id: z.string().guid(),
  deviceId: z.string().guid(),
  channel: zDeviceActionChannel,
  performedBy: z.object({ id: z.string().guid(), name: z.string() }),
  outcome: zDeviceActionOutcome,
  failure: zDeviceActionFailure.nullable(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
});

export const zFlashAction = zDeviceActionRecord.extend({
  kind: z.literal("flash"),
  written: zFlashWritten,
});

/**
 * What a credentials write at a bench put on the unit. The private key and the Wi-Fi networks
 * went only into the settings image, so the row keeps neither.
 */
export const zCredentialsWritten = z.object({
  thingName: z.string(),
  experimentId: z.string().guid().describe("The experiment the image points the unit at"),
  certificateId: z
    .string()
    .nullable()
    .describe("The device's certificate when the write started; null when it held none"),
});

export const zCredentialsAction = zDeviceActionRecord.extend({
  kind: z.literal("credentials"),
  written: zCredentialsWritten,
});

/** What an action wrote is shaped per kind; a kind joins the union with its first writer. */
export const zDeviceAction = z.discriminatedUnion("kind", [zFlashAction, zCredentialsAction]);

export const zDeviceActionList = zPaginated(zDeviceAction);

export const zDeviceActionListQuery = zIotDevicePathParam.extend({
  kind: zDeviceActionKind.optional(),
  ...zPaginationQuery.shape,
});

export const zStartDeviceFlashBody = zIotDevicePathParam.merge(zFlashWritten);

export const zDeviceFlashPathParam = zIotDevicePathParam.extend({
  flashId: z.string().guid(),
});

export const zFinishDeviceFlashBody = zDeviceFlashPathParam
  .extend({
    outcome: zDeviceActionResult,
    failure: zReportedDeviceActionFailure.optional(),
  })
  .refine((body) => (body.outcome === "failed") === (body.failure !== undefined), {
    message: "A failure is reported exactly when the flash failed",
    path: ["failure"],
  });

/** A write of a settings image the page already holds, so the row is started without issuing. */
export const zStartDeviceCredentialsWriteBody = zIotDevicePathParam.extend({
  retriedWriteId: z
    .string()
    .guid()
    .describe(
      "An earlier write of the same image, whose thing name, experiment and certificate the row copies",
    ),
});

export const zDeviceCredentialsWritePathParam = zIotDevicePathParam.extend({
  writeId: z.string().guid(),
});

export const zFinishDeviceCredentialsWriteBody = zDeviceCredentialsWritePathParam
  .extend({
    outcome: zDeviceActionResult,
    failure: zReportedDeviceActionFailure.optional(),
  })
  .refine((body) => (body.outcome === "failed") === (body.failure !== undefined), {
    message: "A failure is reported exactly when the write failed",
    path: ["failure"],
  });

export type DeviceActionKind = z.infer<typeof zDeviceActionKind>;
export type DeviceActionChannel = z.infer<typeof zDeviceActionChannel>;
export type DeviceActionOutcome = z.infer<typeof zDeviceActionOutcome>;
export type DeviceActionResult = z.infer<typeof zDeviceActionResult>;
export type FlashWritten = z.infer<typeof zFlashWritten>;
export type DeviceActionFailure = z.infer<typeof zDeviceActionFailure>;
export type FlashAction = z.infer<typeof zFlashAction>;
export type CredentialsWritten = z.infer<typeof zCredentialsWritten>;
export type CredentialsAction = z.infer<typeof zCredentialsAction>;
export type DeviceAction = z.infer<typeof zDeviceAction>;
export type DeviceActionList = z.infer<typeof zDeviceActionList>;
export type DeviceActionListQuery = z.infer<typeof zDeviceActionListQuery>;
export type StartDeviceFlashBody = z.infer<typeof zStartDeviceFlashBody>;
export type FinishDeviceFlashBody = z.infer<typeof zFinishDeviceFlashBody>;
export type StartDeviceCredentialsWriteBody = z.infer<typeof zStartDeviceCredentialsWriteBody>;
export type FinishDeviceCredentialsWriteBody = z.infer<typeof zFinishDeviceCredentialsWriteBody>;
