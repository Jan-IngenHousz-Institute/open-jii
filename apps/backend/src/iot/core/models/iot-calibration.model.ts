import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";

import { zCaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { ActiveCalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  zAppliedCalibrationBlocks,
  zCalibrationBlocks,
  zCalibrationFamily,
  zCalibrationOutputSchema,
  zCalibrationRunParams,
  zCalibrationRunPayload,
  zCalibrationWriteResults,
  zSkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  calibrationDefinitionVersions,
  calibrationDefinitions,
  calibrationRuns,
  deviceCalibrations,
} from "@repo/database";

export const createCalibrationDefinitionSchema = createInsertSchema(calibrationDefinitions)
  .omit({
    id: true,
    createdAt: true,
    updatedAt: true,
    createdBy: true,
    organizationId: true,
    version: true,
  })
  .extend({
    family: zCalibrationFamily,
    captureProcedure: zCaptureProcedure,
    outputSchema: zCalibrationOutputSchema,
  });

// Narrower than the sensor enum: phones have no calibrations.
export const selectCalibrationDefinitionSchema = createSelectSchema(calibrationDefinitions)
  .omit({ searchVector: true })
  .extend({
    family: zCalibrationFamily,
    captureProcedure: zCaptureProcedure,
    outputSchema: zCalibrationOutputSchema,
  });

export const selectCalibrationDefinitionVersionSchema = createSelectSchema(
  calibrationDefinitionVersions,
).extend({
  captureProcedure: zCaptureProcedure,
  outputSchema: zCalibrationOutputSchema,
});

export const selectCalibrationRunSchema = createSelectSchema(calibrationRuns).extend({
  payload: zCalibrationRunPayload.nullable(),
  params: zCalibrationRunParams.nullable(),
  blocks: zCalibrationBlocks.nullable(),
  skippedSeries: zSkippedSeriesList.nullable(),
  preInfo: z.record(z.string(), z.unknown()).nullable(),
  postInfo: z.record(z.string(), z.unknown()).nullable(),
});

export const selectDeviceCalibrationSchema = createSelectSchema(deviceCalibrations).extend({
  blocks: zAppliedCalibrationBlocks,
  writeResults: zCalibrationWriteResults.nullable(),
  verification: zCalibrationRunPayload.nullable(),
});

export type CreateCalibrationDefinitionDto = z.infer<typeof createCalibrationDefinitionSchema>;
/** The detail read names the owning organization; the list rows do not join for it. */
export type CalibrationDefinitionDto = z.infer<typeof selectCalibrationDefinitionSchema> & {
  organizationName?: string | null;
};
export type CalibrationDefinitionVersionDto = z.infer<
  typeof selectCalibrationDefinitionVersionSchema
>;

/** A version row read with the name of whoever released it. */
export type CalibrationReleaseDto = CalibrationDefinitionVersionDto & {
  releasedByName?: string;
};

/** Whether the definition is still a draft, and once released, when and by whom. */
export interface CalibrationReleaseStateDto {
  isDraft: boolean;
  releasedAt: Date | null;
  releasedBy: string | null;
  releasedByName?: string;
  latestReleasedVersion: number | null;
}

export type CalibrationDefinitionSummaryDto = CalibrationDefinitionDto & CalibrationReleaseStateDto;

export type CalibrationRunDto = z.infer<typeof selectCalibrationRunSchema>;
export type DeviceCalibrationDto = z.infer<typeof selectDeviceCalibrationSchema>;

/** Run row plus the number of the version it recorded (join-derived); null for a test run. */
export type CalibrationRunWithVersionDto = CalibrationRunDto & { definitionVersion: number | null };

/** A run as a list shows it: the readings stay with the single run, which is the only place the wire carries them. */
export type CalibrationRunSummaryDto = Omit<CalibrationRunWithVersionDto, "payload">;

/** The rows carry Dates; the controller's `formatDates` is what makes the wire shape. */
export type ActiveCalibrationBlockDto = Omit<
  ActiveCalibrationBlock,
  "validFrom" | "writtenToDeviceAt"
> & {
  validFrom: Date;
  writtenToDeviceAt: Date | null;
};

/** Assembled per device from the newest approval of each block, so it has no row of its own. */
export interface ActiveDeviceCalibrationDto {
  deviceId: string;
  blocks: Record<string, ActiveCalibrationBlockDto>;
}

/**
 * Sandbox response: "computed" carries validated blocks, "compute_failed" is the
 * script's fault, "error" a malformed event or handler fault.
 */
export const zCalibrationSandboxResponse = z.discriminatedUnion("status", [
  z.object({ status: z.literal("computed"), blocks: zCalibrationBlocks }),
  z.object({
    status: z.literal("compute_failed"),
    error: z.string(),
    reasons: z.array(z.string()).optional(),
    traceback: z.array(z.string()).optional(),
  }),
  z.object({ status: z.literal("error"), error: z.string() }),
]);

export type CalibrationSandboxResponse = z.infer<typeof zCalibrationSandboxResponse>;
