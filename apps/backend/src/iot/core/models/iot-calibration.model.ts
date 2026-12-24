import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";

import { zCaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type {
  ActiveCalibrationBlock,
  CalibrationDefinitionRun,
  CalibrationDefinitionRunPoint,
  CalibrationFit,
  FirmwareRange,
  RecordedBenchInstrumentList,
  RunBenchInstrumentList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  zAppliedCalibrationBlocks,
  zCalibrationBlocks,
  zCalibrationFamily,
  zCalibrationOutputSchema,
  zCalibrationRunParams,
  zCalibrationRunPayload,
  zCalibrationWriteExchanges,
  zCalibrationWriteResults,
  zRecordedBenchInstrumentList,
  zUnitNameWrite,
  zSkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  calibrationDefinitionVersions,
  calibrationDefinitions,
  calibrationRuns,
  deviceCalibrationWrites,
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
  instruments: zRecordedBenchInstrumentList.nullable(),
  unitName: zUnitNameWrite.nullable(),
  preInfo: z.record(z.string(), z.unknown()).nullable(),
  postInfo: z.record(z.string(), z.unknown()).nullable(),
});

export const selectDeviceCalibrationWriteSchema = createSelectSchema(deviceCalibrationWrites)
  .omit({ calibrationId: true, writeId: true })
  .extend({
    reportedByName: z.string().nullable(),
    results: zCalibrationWriteResults,
    exchanges: zCalibrationWriteExchanges.nullable(),
  });

export const selectDeviceCalibrationSchema = createSelectSchema(deviceCalibrations).extend({
  blocks: zAppliedCalibrationBlocks,
  writeResults: zCalibrationWriteResults.nullable(),
  verification: zCalibrationRunPayload.nullable(),
  writes: z.array(selectDeviceCalibrationWriteSchema),
  supersededAt: z.date().nullable(),
  blockSupersededAt: z.record(z.string(), z.date().nullable()),
  blockWrittenAt: z.record(z.string(), z.date().nullable()),
});

export type CreateCalibrationDefinitionDto = z.infer<typeof createCalibrationDefinitionSchema>;
/** The detail read names the owning organization; the list rows do not join for it. */
export type CalibrationDefinitionDto = z.infer<typeof selectCalibrationDefinitionSchema> & {
  organizationName?: string | null;
};
export type CalibrationDefinitionVersionDto = z.infer<
  typeof selectCalibrationDefinitionVersionSchema
>;

/** A released version without what it runs, and the name of whoever released it. */
export type CalibrationReleaseDto = Omit<
  CalibrationDefinitionVersionDto,
  "captureProcedure" | "script" | "outputSchema"
> & {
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

export type CalibrationDefinitionSummaryDto = Omit<
  CalibrationDefinitionDto,
  "captureProcedure" | "script" | "outputSchema" | "minFirmwareVersion" | "maxFirmwareVersion"
> &
  CalibrationReleaseStateDto;

/** With `fit` when the list was asked for a unit's firmware. */
export type FittedCalibrationDefinitionDto = CalibrationDefinitionSummaryDto & {
  fit?: CalibrationFit;
};

export type CalibrationRunDto = z.infer<typeof selectCalibrationRunSchema>;
export type DeviceCalibrationWriteDto = z.infer<typeof selectDeviceCalibrationWriteSchema>;
export type DeviceCalibrationDto = z.infer<typeof selectDeviceCalibrationSchema>;
export type DeviceCalibrationWriteSummaryDto = Omit<DeviceCalibrationWriteDto, "exchanges">;
/** The firmware the unit named in a calibration's run, and the range of the version the run relied on. */
export type CalibrationRunFirmwareDto = Pick<
  CalibrationRunDto,
  "inputSource" | "firmwareVersion" | "createdAt"
> & { versionRange: FirmwareRange | null };

/** A calibration whose writes leave out their exchanges, for reads that need only the verdicts. */
export type DeviceCalibrationSummaryDto = Omit<DeviceCalibrationDto, "writes"> & {
  writes: DeviceCalibrationWriteSummaryDto[];
  run: CalibrationRunFirmwareDto;
};

/** Run row plus the number of the version it recorded (join-derived); null for a test run. */
export type CalibrationRunWithVersionDto = CalibrationRunDto & { definitionVersion: number | null };

/** A run as its own page reads it, naming who ran it, who reviewed it and each declared instrument. */
export type CalibrationRunDetailDto = Omit<RecordedCalibrationRunDetailDto, "instruments"> & {
  instruments: RunBenchInstrumentList | null;
};

/** The same run before its declared instruments are named: each is the revision the bench recorded. */
export type RecordedCalibrationRunDetailDto = CalibrationRunWithVersionDto & {
  requestedByName: string | null;
  reviewedByName: string | null;
};

/** A run as a list shows it: the readings stay with the single run, which is the only place the wire carries them. */
export type CalibrationRunSummaryDto = Omit<CalibrationRunWithVersionDto, "payload">;

/** A run as runs of one calibration are compared across devices; `formatDates` makes the wire shape. */
export type CalibrationDefinitionRunDto = Omit<
  CalibrationDefinitionRun,
  "reviewedAt" | "finishedAt" | "createdAt" | "writtenToDeviceAt"
> & {
  reviewedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  writtenToDeviceAt: Date | null;
};

/** A run as the coefficient chart draws it. */
export type CalibrationDefinitionRunPointDto = Omit<CalibrationDefinitionRunPoint, "createdAt"> & {
  createdAt: Date;
};

/** The same run before its declared instruments are named. */
export type RecordedCalibrationDefinitionRunDto = Omit<
  CalibrationDefinitionRunDto,
  "instruments"
> & {
  instruments: RecordedBenchInstrumentList | null;
};

/** The range of the version a run relied on, and when that run was recorded. */
export type ProvenFirmwareRangeDto = FirmwareRange & { provenAt: Date };

/** The rows carry Dates; the controller's `formatDates` is what makes the wire shape. */
export type ActiveCalibrationBlockDto = Omit<
  ActiveCalibrationBlock,
  "validFrom" | "writtenToDeviceAt" | "firmwareRange" | "onDevice"
> & {
  validFrom: Date;
  writtenToDeviceAt: Date | null;
  firmwareRange: ProvenFirmwareRangeDto | null;
  onDevice: { calibrationId: string; firmwareRange: ProvenFirmwareRangeDto | null } | null;
};

/** Assembled per device from the newest approval of each block, so it has no row of its own. */
export interface ActiveDeviceCalibrationDto {
  deviceId: string;
  blocks: Record<string, ActiveCalibrationBlockDto>;
  benchFirmware: { version: string; reportedAt: Date } | null;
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
