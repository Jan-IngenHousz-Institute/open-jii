import { z } from "zod";

import { zReasonRefusal } from "../../../shared/errors.ts";
import type { OutputSchemaCheck } from "../../../shared/errors.ts";
import { zPaginated, zPaginationQuery } from "../../../shared/listing.ts";
import { zResourceCapabilities } from "../../authorization/capabilities.schema.ts";
import type { SensorFamily } from "../../protocol/protocol.schema.ts";
import { zSensorFamily } from "../../protocol/protocol.schema.ts";
import { zVisibility } from "../../visibility/visibility.schema.ts";
import { multispeqAddressHolds, normalizedSerial, zIotDevicePathParam } from "../iot.schema.ts";
import {
  MAX_PROCEDURE_STEPS,
  MAX_RIG_INSTRUMENTS,
  zCaptureProcedure,
  zRigDeclarationRef,
} from "./iot-calibration-procedure.schema.ts";

// Phones self-register and have no calibration surface.
export const zCalibrationFamily = zSensorFamily.exclude(["mobile"]);

const COEFFICIENT_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const zCoefficientName = z.string().regex(COEFFICIENT_NAME_PATTERN);

const zNumberCoefficientSpec = z
  .object({
    type: z.literal("number"),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
  })
  .strict();

/** Entries in a per-channel coefficient, bounded by the widest sensor the platform writes. */
export const MAX_COEFFICIENT_ARRAY_LENGTH = 64;

const zIntegerArrayCoefficientSpec = z
  .object({
    type: z.literal("integer_array"),
    length: z.number().int().min(1).max(MAX_COEFFICIENT_ARRAY_LENGTH),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
  })
  .strict();

// One coefficient per channel of a multi-channel sensor, written one entry at a time.
const zNumberArrayCoefficientSpec = z
  .object({
    type: z.literal("number_array"),
    length: z.number().int().min(1).max(MAX_COEFFICIENT_ARRAY_LENGTH),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
  })
  .strict();

// Bounds the wrong way round would refuse every value a fit could produce.
export const zCoefficientSpec = z
  .discriminatedUnion("type", [
    zNumberCoefficientSpec,
    zIntegerArrayCoefficientSpec,
    zNumberArrayCoefficientSpec,
  ])
  .refine((spec) => spec.min === undefined || spec.max === undefined || spec.min <= spec.max, {
    message: "A coefficient's min must not exceed its max",
  });

// A block with no coefficient would compute nothing, pass review, and apply an empty write.
export const zCalibrationOutputSchema = z
  .object({
    blocks: z
      .record(zCoefficientName, z.record(zCoefficientName, zCoefficientSpec))
      .refine((blocks) => Object.keys(blocks).length > 0, {
        message: "At least one block is required",
      })
      .refine((blocks) => Object.values(blocks).every((block) => Object.keys(block).length > 0), {
        message: "Every block needs at least one coefficient",
      }),
  })
  .strict();

/**
 * Families disagree on shape: Ambit "1.1.3", MiniPAR "1.03"; a missing patch compares as
 * zero. The length is the definition column's, so nothing the contract accepts fails to store.
 */
export const zFirmwareVersion = z
  .string()
  .max(32)
  .regex(/^\d+(\.\d+){1,2}$/);

/**
 * What a device answers, rather than what an author declares: firmware in the field carries
 * release suffixes ("1.1.3-rc2"), and dropping such a version rather than recording it made
 * a floored definition refuse the run for reporting nothing at all.
 */
export const zReportedFirmwareVersion = z
  .string()
  .trim()
  .max(32)
  .regex(/^\d+(\.\d+){1,2}(?:[-+][0-9A-Za-z][0-9A-Za-z.-]*)?$/);

const FIRMWARE_RANGE_ORDER = {
  message: "The newest firmware must not be below the oldest",
  path: ["maxFirmwareVersion"],
};

/** The firmware a version applies to, from its oldest to its newest; a null end is open. */
export const zFirmwareRange = z.object({
  minFirmwareVersion: zFirmwareVersion.nullable(),
  maxFirmwareVersion: zFirmwareVersion.nullable(),
});

// Whether an array holds integers is the output schema's call, checked against its spec.
export const zCoefficientValue = z.union([z.number().finite(), z.array(z.number().finite())]);

/**
 * A bench run is routinely partial; each block records its own outcome so one
 * absent reference or declined step does not fail the session.
 */
export const zCalibrationBlockStatus = z.enum(["computed", "rejected", "skipped"]);

/**
 * A block's fit and quality records are free-form, and they land in a row that
 * is read on every run listing, so they are bounded like the info records are.
 */
const BLOCK_RECORD_MAX_BYTES = 16_384;
const zBlockRecord = z
  .record(z.string(), z.unknown())
  .refine((record) => JSON.stringify(record).length <= BLOCK_RECORD_MAX_BYTES, {
    message: `A block record must serialise to at most ${BLOCK_RECORD_MAX_BYTES} bytes`,
  });

/** Coefficients are present exactly when a block computed; a rejected block keeps its QC record. */
export const zCalibrationBlock = z
  .object({
    status: zCalibrationBlockStatus,
    coefficients: z.record(zCoefficientName, zCoefficientValue).optional(),
    fit: zBlockRecord.optional(),
    quality: zBlockRecord.optional(),
    reason: z.string().max(2000).optional(),
  })
  .refine((block) => (block.status === "computed") === (block.coefficients !== undefined), {
    message: "Coefficients are present exactly when a block computed",
  });

export const zCalibrationBlocks = z.record(zCoefficientName, zCalibrationBlock);

/** Blocks that produced coefficients; the only ones approval ever applies. */
export const zAppliedCalibrationBlocks = z.record(
  zCoefficientName,
  z.object({
    coefficients: z.record(zCoefficientName, zCoefficientValue),
    fit: zBlockRecord.optional(),
    quality: zBlockRecord.optional(),
  }),
);

// "computed", not "fit_ok": some calibrations pass blocks through with no fitting.
// A run is computed when any block produced coefficients.
export const zCalibrationRunStatus = z.enum([
  "running",
  "computed",
  "compute_failed",
  "error",
  "approved",
  "rejected",
]);

export const zCalibrationInputSource = z.enum(["bench_wizard", "external_bench"]);

export const zCalibrationDefinition = z.object({
  id: z.string().guid(),
  family: zCalibrationFamily,
  name: z.string(),
  description: z.string().nullable(),
  version: z.number().int().positive(),
  captureProcedure: zCaptureProcedure,
  script: z.string(),
  outputSchema: zCalibrationOutputSchema,
  // Older firmware is refused: unknown commands would produce numbers that look like data.
  minFirmwareVersion: zFirmwareVersion.nullable(),
  /** Null is open-ended; newer firmware may store coefficients in another unit. */
  maxFirmwareVersion: zFirmwareVersion.nullable(),
  organizationId: z.string().guid().nullable(),
  /** Absent for a personal workspace, which is not a name anyone should be shown. */
  organizationName: z.string().nullish(),
  visibility: zVisibility,
  createdBy: z.string().guid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

/**
 * A draft stays editable and its runs are test runs, which are never approved. Releasing
 * copies its current version into a row that never changes, and runs from then on rely on it.
 */
export const zCalibrationReleaseState = z.object({
  isDraft: z.boolean(),
  releasedAt: z.string().datetime().nullable(),
  releasedBy: z.string().guid().nullable(),
  releasedByName: z.string().optional(),
  /** Null until the first release. While a new version is a draft, devices still run this one or an earlier one. */
  latestReleasedVersion: z.number().int().positive().nullable(),
});

/** A definition plus what the caller may do with it; the detail route only. */
export const zCalibrationDefinitionDetail = zCalibrationDefinition
  .extend(zCalibrationReleaseState.shape)
  .extend({
    capabilities: zResourceCapabilities,
    /**
     * Above zero the definition cannot be deleted, since a run records which one it ran. Both
     * counts are null for a caller who may not manage it: they say how much a lab uses it.
     */
    runCount: z.number().int().nonnegative().nullable(),
    /** Runs of the draft, which releasing leaves as they are. */
    testRunCount: z.number().int().nonnegative().nullable(),
    /** The yes or no behind `testRunCount`, for every reader. */
    hasTestRuns: z.boolean(),
  });

/**
 * Whether one unit can be calibrated with a definition, judged as `getCalibrationVersionForFirmware`
 * judges it: the released version its firmware runs on and the rig that version needs, or the
 * refusal that route would answer with.
 */
export const zCalibrationFit = z.discriminatedUnion("fits", [
  z.object({
    fits: z.literal(true),
    version: z.number().int().positive(),
    instruments: zCaptureProcedure.shape.instruments,
    /** The capture writes the device's name onto the unit, which a client asks about first. */
    writesDeviceName: z.boolean(),
  }),
  z.object({ fits: z.literal(false), reason: zReasonRefusal }),
]);

export const zCalibrationDefinitionSummary = zCalibrationDefinition
  .omit({
    captureProcedure: true,
    script: true,
    outputSchema: true,
    minFirmwareVersion: true,
    maxFirmwareVersion: true,
  })
  .extend(zCalibrationReleaseState.shape)
  .extend({
    /** Present when the list was asked for a unit's firmware. */
    fit: zCalibrationFit.optional(),
  });

export const zCalibrationDefinitionList = z.array(zCalibrationDefinitionSummary);

export const zCreateCalibrationDefinitionBody = z
  .object({
    family: zCalibrationFamily,
    name: z.string().trim().min(1).max(255),
    description: z.string().max(2000).optional(),
    captureProcedure: zCaptureProcedure,
    // 1 MB, matching the macro sandbox's handler-side script limit.
    script: z.string().min(1).max(1_000_000),
    outputSchema: zCalibrationOutputSchema,
    minFirmwareVersion: zFirmwareVersion.optional(),
    maxFirmwareVersion: zFirmwareVersion.optional(),
    // Defaults to the creator's personal org; the caller must be a member.
    organizationId: z.string().guid().optional(),
    visibility: zVisibility
      .optional()
      .describe("Defaults to private. Public is one-way: it cannot be made private again"),
  })
  .refine(isFirmwareRangeOrdered, FIRMWARE_RANGE_ORDER);

/**
 * Everything is editable while the definition is a draft, which is the guard the use case
 * applies. Family is included until the first release: it decides which instruments, setpoints
 * and writable coefficients the rest is checked against, and a released version and its runs
 * read it from the definition.
 */
export const zUpdateCalibrationDefinitionBody = z
  .object({
    family: zCalibrationFamily.optional(),
    name: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(2000).nullable().optional(),
    captureProcedure: zCaptureProcedure.optional(),
    script: z.string().min(1).max(1_000_000).optional(),
    outputSchema: zCalibrationOutputSchema.optional(),
    minFirmwareVersion: zFirmwareVersion.nullable().optional(),
    maxFirmwareVersion: zFirmwareVersion.nullable().optional(),
  })
  .refine(isFirmwareRangeOrdered, FIRMWARE_RANGE_ORDER);

export const zCalibrationDefinitionPathParam = z.object({
  definitionId: z.string().guid(),
});

const zUnitFirmware = z.object({
  firmware: zReportedFirmwareVersion.optional().describe("The firmware a unit reported"),
  /** Read when no firmware is sent; a query string carries text, so "true" or "false". */
  firmwareUnreported: z
    .stringbool()
    .optional()
    .describe(
      "The unit answered without naming its firmware, so only a version open at both ends runs on it",
    ),
});

/** With either firmware field, each calibration also says which of its versions that unit runs. */
export const zListCalibrationDefinitionsQuery = z.object({
  family: zCalibrationFamily.optional(),
  /**
   * Whether any version is released, so a calibration with a new version open as a draft still
   * lists as released. A query string carries text, so this reads "true" or "false".
   */
  released: z.stringbool().optional(),
  ...zUnitFirmware.shape,
});

/** What a run relies on once the definition is released; the definition's own row stays editable. */
export const zCalibrationDefinitionVersion = z.object({
  id: z.string().guid(),
  definitionId: z.string().guid(),
  version: z.number().int().positive(),
  captureProcedure: zCaptureProcedure,
  script: z.string(),
  outputSchema: zCalibrationOutputSchema,
  minFirmwareVersion: zFirmwareVersion.nullable(),
  maxFirmwareVersion: zFirmwareVersion.nullable(),
  createdBy: z.string().guid(),
  createdAt: z.string().datetime(),
});

/** A released version as the calibration's list of versions shows it: who, when, and for which firmware. */
export const zCalibrationDefinitionVersionSummary = zCalibrationDefinitionVersion
  .omit({
    captureProcedure: true,
    script: true,
    outputSchema: true,
  })
  .extend({
    releasedByName: z.string().optional(),
  });

export const zCalibrationDefinitionVersionList = z.array(zCalibrationDefinitionVersionSummary);

export const zCalibrationDefinitionVersionPathParam = zCalibrationDefinitionPathParam.extend({
  /** A path carries text, so the number is read from it. */
  version: z.coerce.number().int().positive(),
});

/**
 * The firmware the unit reported, as it reported it. Without either field the latest released
 * version answers, which is the rig to show before the unit has said anything.
 */
export const zCalibrationVersionForFirmwareQuery = zCalibrationDefinitionPathParam.extend(
  zUnitFirmware.shape,
);

/**
 * A structured device reply is kept whole as text, so the script can pick the field it
 * needs; a multi-pulse protocol envelope runs to tens of kilobytes. The interpreter in
 * `packages/iot` refuses a longer reply at the bench, where a retake is cheap, and cannot
 * import this constant, so the two agree by value.
 */
export const MAX_SERIES_CELL_TEXT = 65_536;

/** Every step may produce a series and a retaken companion; a procedure that parses must submit. */
export const MAX_PAYLOAD_SERIES = MAX_PROCEDURE_STEPS * 2;

// Cells hold what instruments and operators produced: numbers, text, arrays, or a compound setpoint.
const zSeriesCell = z.union([
  z.number(),
  z.string().max(MAX_SERIES_CELL_TEXT),
  z.boolean(),
  z.array(z.number()).max(10_000),
  z.record(z.string(), z.union([z.number(), z.string().max(64)])),
]);
const zSeriesRow = z.record(z.string(), zSeriesCell.nullable());

export const zCalibrationRunPayload = z
  .record(z.string(), z.array(zSeriesRow).max(5000))
  .refine((series) => Object.keys(series).length <= MAX_PAYLOAD_SERIES, {
    message: `At most ${MAX_PAYLOAD_SERIES} series per run`,
  });

/**
 * The identifier the connected unit announced for itself: an Ambit's MAC, a MultispeQ's
 * device id. Compared with the platform device's serial number, so a session on the
 * wrong unit is refused rather than recorded against the right one.
 */
const zReportedSerial = z.string().trim().min(1).max(64);

/** Kept whole for the record; the cap stops a client posting megabytes into a row read on every listing. */
const INFO_RECORD_MAX_BYTES = 16_384;
const zInfoRecord = z
  .record(z.string(), z.unknown())
  .refine((info) => JSON.stringify(info).length <= INFO_RECORD_MAX_BYTES, {
    message: `Device info must serialise to at most ${INFO_RECORD_MAX_BYTES} bytes`,
  });

/**
 * An Ambit run's device info: the boot dump's fields as printed and the spectral calibration
 * `get_spec_cal` adds. It travels in the free info record, so other families' info is unchanged.
 */
export const zAmbitDeviceState = z.object({
  family: z.literal("ambit"),
  mac: z.string().optional(),
  firmwareVersion: z.string().optional(),
  firmwareDate: z.string().optional(),
  name: z.string().optional(),
  coefficients: z.record(z.string(), z.number()),
  mlxCoefficients: z.array(z.number()).optional(),
  actinicCurve: z.record(z.string(), z.number()).optional(),
  baseline: z.array(z.number()).optional(),
  // Firmware that predates `get_spec_cal` answers it as an unknown command.
  spectralCalibration: z
    .discriminatedUnion("reported", [
      z.object({
        reported: z.literal(true),
        values: z.record(z.string(), z.union([z.number(), z.array(z.number())])),
      }),
      z.object({ reported: z.literal(false) }),
    ])
    .optional(),
  isComplete: z.boolean(),
});

/**
 * An optional step the bench could not run, and why: a reference that was not plugged in,
 * a gated step the operator declined. Without it the record shows a series missing and
 * nothing about whether that was the plan.
 */
export const zSkippedSeries = z.object({
  series: z.string().regex(COEFFICIENT_NAME_PATTERN),
  reason: z.string().min(1).max(500),
});
export const zSkippedSeriesList = z.array(zSkippedSeries).max(MAX_PROCEDURE_STEPS);

/** Ample for any identity banner; the cap stops a client posting megabytes into a row read on every listing. */
const IDENTITY_LINE_MAX_LENGTH = 1024;

/**
 * A rig role as the Connect step left it. The identity line is what the unit itself
 * answered, firmware included, because each model prints its firmware its own way.
 * `acceptedByOperator` marks a unit of the right model that did not answer to the
 * role's name and was accepted for it by hand. A declared instrument records the revision
 * whose commands the run sent.
 */
const zConnectedBenchInstrument = z.object({
  role: zCoefficientName,
  connected: z.literal(true),
  model: z.string().min(1).max(64),
  identityLine: z.string().min(1).max(IDENTITY_LINE_MAX_LENGTH),
  acceptedByOperator: z.boolean(),
  serial: zReportedSerial.optional(),
  declaration: zRigDeclarationRef.optional(),
});
// An optional role the run went without, so a missing reference is an explicit outcome.
const zMissingBenchInstrument = z.object({
  role: zCoefficientName,
  connected: z.literal(false),
});
export const zRecordedBenchInstrument = z.discriminatedUnion("connected", [
  zConnectedBenchInstrument,
  zMissingBenchInstrument,
]);
export const zRecordedBenchInstrumentList = z
  .array(zRecordedBenchInstrument)
  .max(MAX_RIG_INSTRUMENTS);

/**
 * A declared revision as a run is read back: what the revision calls its instrument, and whether
 * it declares it a reference. A declaration outlives its organization, so both are null only for
 * a revision that is not stored.
 */
export const zRunDeclaredInstrument = zRigDeclarationRef.extend({
  name: z.string().nullable(),
  isReference: z.boolean().nullable(),
});

/** The bench of a run as its own page and the comparison across devices read it. */
export const zRunBenchInstrument = z.discriminatedUnion("connected", [
  zConnectedBenchInstrument.extend({ declaration: zRunDeclaredInstrument.optional() }),
  zMissingBenchInstrument,
]);
export const zRunBenchInstrumentList = z.array(zRunBenchInstrument).max(MAX_RIG_INSTRUMENTS);

export const zSittingId = z
  .string()
  .guid()
  .describe(
    "Names one visit to the bench that works through several units in turn. Every run of that visit carries the same id, and the visit asks for approval once per calibration rather than once per unit. Make a new id for every visit: a run that names an id an earlier visit used tells nobody who already heard of that visit.",
  );

/** Ample for either family's firmware limit, which the bench checks before it writes. */
const UNIT_NAME_MAX_LENGTH = 64;

/**
 * What the unit was called before the run wrote the device's name onto it, and what it read
 * back after. Evidence only: the device a run is recorded against is never found by name.
 */
export const zUnitNameWrite = z.object({
  // Null when the unit reported no name.
  before: z.string().max(UNIT_NAME_MAX_LENGTH).nullable(),
  after: z.string().max(UNIT_NAME_MAX_LENGTH),
});

export const zCalibrationRun = z.object({
  id: z.string().guid(),
  definitionId: z.string().guid(),
  /** The number of the released version the run recorded; null for a test run. */
  definitionVersion: z.number().int().positive().nullable(),
  /** Null for a test run, which ran a draft and cannot be approved. */
  definitionVersionId: z.string().guid().nullable(),
  deviceId: z.string().guid(),
  requestedBy: z.string().guid(),
  inputSource: zCalibrationInputSource,
  status: zCalibrationRunStatus,
  blocks: zCalibrationBlocks.nullable(),
  skippedSeries: zSkippedSeriesList.nullable(),
  instruments: zRecordedBenchInstrumentList.nullable(),
  unitName: zUnitNameWrite.nullable(),
  preInfo: zInfoRecord.nullable(),
  postInfo: zInfoRecord.nullable(),
  firmwareVersion: z.string().nullable(),
  errorMessage: z.string().nullable(),
  reviewedBy: z.string().guid().nullable(),
  reviewedAt: z.string().datetime().nullable(),
  finishedAt: z.string().datetime().nullable(),
  /** Null for a run on one device, outside a sitting. */
  sittingId: zSittingId.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const zCalibrationRunList = z.array(zCalibrationRun);

const zCalibrationRunParamValue = z.union([z.number(), z.string().max(512), z.boolean()]);

/** Run-level operator values (a lamp's certified output, a fixture id); the script sees them as params. */
export const zCalibrationRunParams = z.record(z.string(), zCalibrationRunParamValue);

/**
 * One run with the readings and run settings it was computed from. They are what a fit can
 * be re-derived, re-examined or argued with afterwards, so they travel with the single run
 * rather than with the list, which is read on every device page.
 */
export const zCalibrationRunDetail = zCalibrationRun.extend({
  instruments: zRunBenchInstrumentList.nullable(),
  payload: zCalibrationRunPayload.nullable(),
  params: zCalibrationRunParams.nullable(),
  // Built by the server, so a reader who may not read the people's profiles still sees who.
  requestedByName: z.string().nullable(),
  reviewedByName: z.string().nullable(),
});

/** A block as runs are compared: its coefficients and the R² its quality record reports. */
export const zCalibrationRunBlockSummary = z.object({
  status: zCalibrationBlockStatus,
  coefficients: z.record(zCoefficientName, zCoefficientValue).nullable(),
  r2: z.number().nullable(),
});

/**
 * One run of a calibration on a device the caller's Devices page lists, without the readings.
 * A run follows its device, so it is listed for whoever reads the device now.
 */
export const zCalibrationDefinitionRun = z.object({
  id: z.string().guid(),
  definitionId: z.string().guid(),
  /** The number of the released version the run recorded; null for a test run. */
  definitionVersion: z.number().int().positive().nullable(),
  definitionVersionId: z.string().guid().nullable(),
  deviceId: z.string().guid(),
  // A nameless device goes by its serial number.
  deviceName: z.string(),
  status: zCalibrationRunStatus,
  requestedBy: z.string().guid(),
  requestedByName: z.string().nullable(),
  reviewedBy: z.string().guid().nullable(),
  reviewedByName: z.string().nullable(),
  reviewedAt: z.string().datetime().nullable(),
  finishedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  blocks: z.record(zCoefficientName, zCalibrationRunBlockSummary).nullable(),
  instruments: zRunBenchInstrumentList.nullable(),
  // Set once every block of its calibration still in force has verified on the device; null until then.
  writtenToDeviceAt: z.string().datetime().nullable(),
});

export const zCalibrationDefinitionRunsQuery = zCalibrationDefinitionPathParam.extend({
  /** Runs of a draft, left out unless asked for. A query string carries text, so "true" or "false". */
  testRuns: z.stringbool().optional(),
});

export const zListCalibrationDefinitionRunsQuery = zCalibrationDefinitionRunsQuery.extend(
  zPaginationQuery.shape,
);

export const zCalibrationDefinitionRunPage = zPaginated(zCalibrationDefinitionRun).extend({
  /** The caller's test runs, whether or not this list holds them. */
  testRunCount: z.number().int().nonnegative(),
});

/** A run as the coefficient chart draws it: when, on which device, and each block's single numbers. */
export const zCalibrationDefinitionRunPoint = z.object({
  id: z.string().guid(),
  deviceId: z.string().guid(),
  // A nameless device goes by its serial number.
  deviceName: z.string(),
  createdAt: z.string().datetime(),
  blocks: z.record(zCoefficientName, z.record(zCoefficientName, z.number().finite())),
});

/** The most runs the coefficient chart draws. */
export const MAX_CHART_RUNS = 500;

export const zCalibrationDefinitionRunChart = z.object({
  runs: z.array(zCalibrationDefinitionRunPoint).max(MAX_CHART_RUNS).describe("Newest first"),
  /** Above the number of runs given when the calibration has more than the chart draws. */
  totalCount: z.number().int().nonnegative(),
});

const RUN_PARAMS_MAX_KEYS = 64;
const RUN_PARAMS_MAX_BYTES = 16_384;

/**
 * Run settings as a caller sends them. The caps sit here rather than on `zCalibrationRunParams`,
 * which parses stored rows, so a row stored before a cap changed still reads back.
 */
const zCalibrationRunParamsInput = z
  .record(z.string().min(1).max(64), zCalibrationRunParamValue)
  .refine((params) => Object.keys(params).length <= RUN_PARAMS_MAX_KEYS, {
    message: `At most ${RUN_PARAMS_MAX_KEYS} run settings`,
  })
  .refine(
    (params) => new TextEncoder().encode(JSON.stringify(params)).length <= RUN_PARAMS_MAX_BYTES,
    { message: `Run settings must serialise to at most ${RUN_PARAMS_MAX_BYTES} bytes` },
  )
  .meta({
    description: `At most ${RUN_PARAMS_MAX_KEYS} settings, serialised to at most ${RUN_PARAMS_MAX_BYTES} bytes of UTF-8 JSON.`,
    maxProperties: RUN_PARAMS_MAX_KEYS,
  });

export const zCreateCalibrationRunBody = zIotDevicePathParam.extend({
  definitionId: z.string().guid(),
  /**
   * The released version to run, as the version route picked it for the unit's firmware.
   * Without one, this is a test run of the open draft, refused when no draft is open.
   */
  definitionVersion: z.number().int().positive().optional(),
  payload: zCalibrationRunPayload,
  params: zCalibrationRunParamsInput.optional(),
  preInfo: zInfoRecord.optional(),
  firmwareVersion: zReportedFirmwareVersion.optional(),
  // Absent for a family whose firmware names no unit, which the record then says.
  reportedSerial: zReportedSerial.optional(),
  skippedSeries: zSkippedSeriesList.optional(),
  instruments: zRecordedBenchInstrumentList.optional(),
  sittingId: zSittingId.optional(),
  unitName: zUnitNameWrite.optional(),
});

/**
 * Whether the identifier a unit announced is the platform device's serial number. A MAC is
 * printed with or without separators and in either case, so both sides are reduced to
 * their alphanumerics before comparing. A MultispeQ over USB reports only four bytes of the
 * Bluetooth address it is registered under, which match at its first or last four bytes.
 */
export function serialsMatch(reported: string, registered: string, family: SensorFamily): boolean {
  const left = normalizedSerial(reported);
  const isSameSerial = left.length > 0 && left === normalizedSerial(registered);
  const isAddressPart = family === "multispeq" && multispeqAddressHolds(registered, reported);
  return isSameSerial || isAddressPart;
}

// Blocks a bench tool computed itself: recorded without running the script; QC still applies at approval.
export const zCreateExternalCalibrationRunBody = zIotDevicePathParam.extend({
  definitionId: z.string().guid(),
  /**
   * The released version the bench tool worked from. Without one, the run records the latest
   * released version, and is a test run only while nothing was ever released.
   */
  definitionVersion: z.number().int().positive().optional(),
  blocks: zCalibrationBlocks,
  payload: zCalibrationRunPayload.optional(),
  params: zCalibrationRunParamsInput.optional(),
  preInfo: zInfoRecord.optional(),
  postInfo: zInfoRecord.optional(),
  firmwareVersion: zReportedFirmwareVersion.optional(),
  sittingId: zSittingId.optional(),
});

export const zCalibrationRunPathParam = z.object({
  runId: z.string().guid(),
});

/**
 * One verdict per block, not per run: a session can confirm one gain and fail
 * another. Nothing is rolled back, so a block that failed part way through may
 * have left earlier coefficients on the device; the error names the one that failed.
 */
export const WRITE_ERROR_MAX_CHARS = 2000;

export const zCalibrationWriteResult = z.object({
  verified: z.boolean(),
  error: z.string().max(WRITE_ERROR_MAX_CHARS).optional(),
});

export const zCalibrationWriteResults = z.record(zCoefficientName, zCalibrationWriteResult);

/**
 * What one block's replies and errors may hold together. An Ambit's read-back is its whole
 * boot dump, and every block it verifies keeps a copy, so the cap is sized to that dump with
 * room to spare. A client cuts a longer reply to fit, so the write is still recorded.
 */
export const BLOCK_REPLIES_MAX_CHARS = 16_384;

/** Far above the longest block a writer sends, a MiniPAR's spectral channels and their read-back. */
const MAX_BLOCK_EXCHANGES = 256;

/** One command as it went to the unit and what the unit printed back. */
export const zDeviceExchange = z.object({
  command: z.string().min(1).max(512),
  // Null when the unit printed nothing back, or when the command failed and `error` says why.
  reply: z.string().nullable(),
  // The driver's reason a command failed, quoting the unit's line when it printed one.
  error: z.string().optional(),
  // Set when the reply or error ran past the block's share and only its start was kept.
  cut: z.boolean().optional(),
});

/** One block's exchanges with the unit, in the order they crossed the wire. */
export const zBlockExchanges = z
  .array(zDeviceExchange)
  .max(MAX_BLOCK_EXCHANGES)
  .refine(
    (exchanges) =>
      exchanges.reduce(
        (total, { reply, error }) => total + (reply?.length ?? 0) + (error?.length ?? 0),
        0,
      ) <= BLOCK_REPLIES_MAX_CHARS,
    {
      message: `A block's replies and errors hold at most ${BLOCK_REPLIES_MAX_CHARS} characters together`,
    },
  );

export const zCalibrationWriteExchanges = z.record(zCoefficientName, zBlockExchanges);

/** One write to the unit as it was reported. The log is append-only, so a later write never rewrites an earlier one. */
export const zCalibrationWrite = z.object({
  id: z.string().guid(),
  reportedAt: z.string().datetime(),
  // Null for a write recorded before reports named who made them.
  reportedBy: z.string().guid().nullable(),
  reportedByName: z.string().nullable(),
  reportedSerial: zReportedSerial.nullable(),
  results: zCalibrationWriteResults,
  // Null for a write recorded before reports kept the commands and replies.
  exchanges: zCalibrationWriteExchanges.nullable(),
});

export const zDeviceCalibration = z.object({
  id: z.string().guid(),
  deviceId: z.string().guid(),
  runId: z.string().guid(),
  // Only the blocks that computed; rejected and skipped ones stay on the run.
  blocks: zAppliedCalibrationBlocks,
  approvedBy: z.string().guid(),
  validFrom: z.string().datetime(),
  // When a later approval replaced the last of its blocks; null while any is still in force.
  supersededAt: z.string().datetime().nullable(),
  // When a later approval replaced each applied block; null while the block is in force.
  blockSupersededAt: z.record(zCoefficientName, z.string().datetime().nullable()),
  // The report in which the last block still in force verified, and fixed from then on.
  writtenToDeviceAt: z.string().datetime().nullable(),
  // What the unit reported in the report that set writtenToDeviceAt; null when it reported none.
  writtenSerial: zReportedSerial.nullable(),
  // The latest report's results. A replaced block keeps the result it had; `writes` keeps every write.
  writeResults: zCalibrationWriteResults.nullable(),
  writes: z.array(zCalibrationWrite),
  // Each applied block's first verified report while it was in force, or null when there is none.
  blockWrittenAt: z.record(zCoefficientName, z.string().datetime().nullable()),
  // What the procedure's verify phase read after the write, in the run payload's shape.
  verification: zCalibrationRunPayload.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

/** A calibration in its device's history: each write with its verdicts, without what the unit printed. */
export const zDeviceCalibrationSummary = zDeviceCalibration.extend({
  writes: z.array(zCalibrationWrite.omit({ exchanges: true })),
});

export const zDeviceCalibrationList = z.array(zDeviceCalibrationSummary);

/** A version's range, and when a run on firmware inside it was recorded. */
const zProvenFirmwareRange = zFirmwareRange.extend({
  provenAt: z.string().datetime().describe("When the run was recorded"),
});

const zMadeForRange = zProvenFirmwareRange
  .nullable()
  .describe(
    "The firmware range of the version the run relied on. Null when the run named no firmware, or named one outside that range, so the range does not say which firmware the calibration was made for.",
  );

/**
 * One block of coefficients the device is running on, and the session that put it there.
 *
 * A device holds its blocks independently and a session need not produce all of them, so
 * what is in force is assembled from the newest approval per block rather than read off
 * the newest approval. Without that, re-running one bench procedure would make the record
 * claim the device had lost everything the other procedures calibrated.
 */
export const zActiveCalibrationBlock = z.object({
  coefficients: z.record(zCoefficientName, zCoefficientValue),
  fit: zBlockRecord.optional(),
  quality: zBlockRecord.optional(),
  calibrationId: z.string().guid(),
  runId: z.string().guid(),
  validFrom: z.string().datetime(),
  writtenToDeviceAt: z.string().datetime().nullable(),
  writeResult: zCalibrationWriteResult.nullable(),
  firmwareRange: zMadeForRange,
  // The newest calibration of this block that verified on the unit. Until the one in force is
  // written it is an earlier one, and null while the unit never took any.
  onDevice: z.object({ calibrationId: z.string().guid(), firmwareRange: zMadeForRange }).nullable(),
});

export const zActiveDeviceCalibration = z.object({
  deviceId: z.string().guid(),
  blocks: z.record(zCoefficientName, zActiveCalibrationBlock),
  // What the unit named at the bench in its newest approved run; null when it named none there.
  benchFirmware: z.object({ version: z.string(), reportedAt: z.string().datetime() }).nullable(),
});

export const zDeviceCalibrationPathParam = z.object({
  calibrationId: z.string().guid(),
});

// Addresses the applied row rather than the device's active calibration, so a concurrent
// approval cannot get this write recorded on it.
export const zReportDeviceCalibrationWriteBody = zDeviceCalibrationPathParam.extend({
  writeId: z
    .string()
    .guid()
    .describe(
      "Names one write to the unit. Every report of that write, including a retry and the report of its check, sends the same id.",
    ),
  // A report confirming no block at all would still stamp the calibration as written.
  writeResults: zCalibrationWriteResults.refine((results) => Object.keys(results).length > 0, {
    message: "A write report names at least one block",
  }),
  exchanges: zCalibrationWriteExchanges.describe(
    "Per block, every command sent to the unit and its reply, in order, up to where the block stopped.",
  ),
  // Device state after the write; the counterpart of preInfo.
  postInfo: zInfoRecord.optional(),
  verification: zCalibrationRunPayload.optional(),
  reportedSerial: zReportedSerial.optional(),
});

/**
 * Order two firmware versions, or null when either is not one. Devices report only the
 * numeric core, so a release suffix is not compared and a missing patch is zero.
 */
export function compareFirmwareVersions(a: string, b: string): number | null {
  const left = parseFirmwareVersion(a);
  const right = parseFirmwareVersion(b);
  if (!left || !right) {
    return null;
  }

  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) {
      return left[index] - right[index];
    }
  }
  return 0;
}

/**
 * Deliberately looser than `zFirmwareVersion`, which is anchored: that one validates the
 * floor an author declares, this one reads what a device reports, and a device may append
 * a release suffix the numeric core does not carry.
 */
function parseFirmwareVersion(value: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(value.trim());
  if (!match) {
    return null;
  }
  const [, major, minor, patch = "0"] = match;
  return [Number(major), Number(minor), Number(patch)];
}

/**
 * Why a device's firmware does not meet a definition's floor, or null when it does. Older
 * firmware answers unknown commands with numbers that look like data, so a run is refused
 * rather than recorded against a device that cannot have produced it.
 */
export function firmwareFloorIssue(
  required: string | null,
  reported: string | undefined,
): string | null {
  if (!required) {
    return null;
  }
  if (!reported) {
    return `This calibration requires firmware ${required}; the device did not report a version`;
  }

  const comparison = compareFirmwareVersions(reported, required);
  if (comparison === null) {
    return `Could not compare the device firmware ${reported} against the required ${required}`;
  }
  if (comparison < 0) {
    return `This calibration requires firmware ${required}; the device reports ${reported}`;
  }
  return null;
}

/** One failed output schema check, with the English sentence a log or an external tool reads. */
export type OutputSchemaViolation = OutputSchemaCheck & { message: string };

/**
 * Why a device's firmware is past a version's newest, or null when it is not. The newest is
 * inclusive and compares as the floor does, so a range ending at "1.05" refuses "1.05.1".
 */
export function firmwareCeilingIssue(
  newest: string | null,
  reported: string | undefined,
): string | null {
  if (!newest) {
    return null;
  }
  if (!reported) {
    return `This calibration applies up to firmware ${newest}; the device did not report a version`;
  }

  const comparison = compareFirmwareVersions(reported, newest);
  if (comparison === null) {
    return `Could not compare the device firmware ${reported} against the newest ${newest}`;
  }
  if (comparison > 0) {
    return `This calibration applies up to firmware ${newest}; the device reports ${reported}`;
  }
  return null;
}

/** Why a device's firmware falls outside a version's range, or null when the range holds it. */
export function firmwareRangeIssue(
  range: FirmwareRange,
  reported: string | undefined,
): string | null {
  return (
    firmwareFloorIssue(range.minFirmwareVersion, reported) ??
    firmwareCeilingIssue(range.maxFirmwareVersion, reported)
  );
}

/** Whether a range holds a firmware, or null when either is unknown or the firmware carries no number. */
export function firmwareRangeHolds(
  range: FirmwareRange | null,
  firmware: string | null,
): boolean | null {
  const isComparable =
    range !== null && firmware !== null && parseFirmwareVersion(firmware) !== null;
  return isComparable ? firmwareRangeIssue(range, firmware) === null : null;
}

/**
 * Whether a calibration fits a firmware seen on its unit, or null when that is unknown. Its run
 * showed the unit on firmware inside the range, so an older sighting says nothing against it.
 */
function calibrationFits(
  madeFor: ProvenFirmwareRange | null,
  firmware: string,
  seenAt: string | undefined,
): boolean | null {
  if (madeFor === null) {
    return null;
  }
  const isSeenBeforeRun = seenAt !== undefined && Date.parse(seenAt) < Date.parse(madeFor.provenAt);
  return isSeenBeforeRun || firmwareRangeHolds(madeFor, firmware);
}

/** A block with a calibration made for other firmware than the unit runs. */
export interface OutdatedCalibrationBlock {
  name: string;
  /** The session of the calibration in force. */
  runId: string;
  /** The firmware the calibration the unit has left behind was made for. */
  madeFor: FirmwareRange;
  /** That calibration is the one last verified on the unit, from before the one in force. */
  isLastVerified: boolean;
  /** The calibration in force fits this firmware and can still be written. */
  isWriteEnough: boolean;
}

/**
 * The blocks that need recalibration on the given firmware, seen on the unit at `seenAt`, or
 * judged as of now without one. The calibration in force is judged first, then the one last
 * verified on the unit, so an approval that fits clears nothing until it is written and verified.
 * An unknown range or firmware marks nothing.
 */
export function outdatedCalibrationBlocks(
  calibration: ActiveDeviceCalibration,
  firmware: string,
  seenAt?: string,
): OutdatedCalibrationBlock[] {
  return Object.entries(calibration.blocks).flatMap(([name, block]): OutdatedCalibrationBlock[] => {
    const { runId, firmwareRange: inForce } = block;
    const lastVerified = block.onDevice?.firmwareRange ?? null;

    const inForceFits = calibrationFits(inForce, firmware, seenAt);
    if (inForce !== null && inForceFits === false) {
      return [{ name, runId, madeFor: inForce, isLastVerified: false, isWriteEnough: false }];
    }

    if (lastVerified !== null && calibrationFits(lastVerified, firmware, seenAt) === false) {
      const isWriteEnough = inForceFits === true;
      return [{ name, runId, madeFor: lastVerified, isLastVerified: true, isWriteEnough }];
    }

    return [];
  });
}

/** A range whose newest is below its oldest holds no firmware at all. */
export function isFirmwareRangeOrdered(range: {
  minFirmwareVersion?: string | null;
  maxFirmwareVersion?: string | null;
}): boolean {
  if (!range.minFirmwareVersion || !range.maxFirmwareVersion) {
    return true;
  }
  const comparison = compareFirmwareVersions(range.maxFirmwareVersion, range.minFirmwareVersion);
  return comparison !== null && comparison >= 0;
}

/**
 * Why produced blocks do not satisfy the definition's output schema, empty when they do.
 *
 * A cross-document rule: zod validates one document, and cannot say that these coefficient
 * names must be the names the definition declares. Only computed blocks carry coefficients;
 * rejected and skipped ones are recorded outcomes, not violations.
 */
export function validateCalibrationBlocks(
  blocks: CalibrationBlocks,
  outputSchema: CalibrationOutputSchema,
): OutputSchemaViolation[] {
  const violations: OutputSchemaViolation[] = [];
  const specByBlock = new Map(Object.entries(outputSchema.blocks));

  for (const name of specByBlock.keys()) {
    if (!(name in blocks)) {
      violations.push({
        code: "SCHEMA_BLOCK_MISSING",
        values: { block: name },
        message: `Block '${name}' is required by the output schema but missing`,
      });
    }
  }
  for (const name of Object.keys(blocks)) {
    if (!specByBlock.has(name)) {
      violations.push({
        code: "SCHEMA_BLOCK_UNDECLARED",
        values: { block: name },
        message: `Block '${name}' is not declared in the output schema`,
      });
    }
  }

  for (const [blockName, block] of Object.entries(blocks)) {
    const coefficientSpecs = specByBlock.get(blockName);
    if (!coefficientSpecs) {
      continue;
    }
    if (block.status !== "computed" || !block.coefficients) {
      continue;
    }

    const specByCoefficient = new Map(Object.entries(coefficientSpecs));
    const coefficients = block.coefficients;

    for (const name of specByCoefficient.keys()) {
      if (!(name in coefficients)) {
        const coefficient = `${blockName}.${name}`;
        violations.push({
          code: "COEFFICIENT_MISSING",
          values: { coefficient },
          message: `Coefficient '${coefficient}' is required but missing`,
        });
      }
    }
    for (const [name, value] of Object.entries(coefficients)) {
      const coefficient = `${blockName}.${name}`;
      const coefficientSpec = specByCoefficient.get(name);
      if (!coefficientSpec) {
        violations.push({
          code: "COEFFICIENT_UNDECLARED",
          values: { coefficient },
          message: `Coefficient '${coefficient}' is not declared in the output schema`,
        });
        continue;
      }
      violations.push(...checkCoefficient(coefficient, value, coefficientSpec));
    }
    // A failed quality record does not fail the block here: whether it travels as advice or
    // rejects the block is the script's decision, and the seeded scripts reject it, as the
    // bench tool keeps the existing gain.
  }

  return violations;
}

/** The blocks approval applies: the computed ones, stripped of their status. */
export function appliedCalibrationBlocks(blocks: CalibrationBlocks): AppliedCalibrationBlocks {
  const applied: AppliedCalibrationBlocks = {};
  for (const [name, block] of Object.entries(blocks)) {
    if (block.status === "computed" && block.coefficients) {
      applied[name] = {
        coefficients: block.coefficients,
        ...(block.fit ? { fit: block.fit } : {}),
        ...(block.quality ? { quality: block.quality } : {}),
      };
    }
  }
  return applied;
}

/**
 * When each block of a calibration was replaced, or null while it is in force. A device holds
 * its blocks independently and a session need not produce all of them, so an approval replaces
 * only the blocks it holds. `later` is what the device approved after this one, newest first.
 */
export function supersededBlocks<Time>(
  blocks: Record<string, unknown>,
  later: { blocks: Record<string, unknown>; validFrom: Time }[],
): Record<string, Time | null> {
  const oldestFirst = [...later].reverse();
  return Object.fromEntries(
    Object.keys(blocks).map((name) => [
      name,
      oldestFirst.find((approval) => name in approval.blocks)?.validFrom ?? null,
    ]),
  );
}

/** The blocks no later approval replaced, which are all a write to the device may send. */
export function blocksInForce<Block>(calibration: {
  blocks: Record<string, Block>;
  blockSupersededAt: Record<string, unknown>;
}): Record<string, Block> {
  return Object.fromEntries(
    Object.entries(calibration.blocks).filter(
      ([name]) => calibration.blockSupersededAt[name] === null,
    ),
  );
}

/** Whether any block produced coefficients; a run with none is a failure. */
export function hasComputedBlock(blocks: CalibrationBlocks): boolean {
  return Object.values(blocks).some((block) => block.status === "computed");
}

function checkBounds(
  coefficient: string,
  value: number,
  spec: CoefficientSpec,
): OutputSchemaViolation[] {
  const violations: OutputSchemaViolation[] = [];
  if (spec.min !== undefined && value < spec.min) {
    violations.push({
      code: "COEFFICIENT_BELOW_MIN",
      values: { coefficient, value, min: spec.min },
      message: `Coefficient '${coefficient}' is ${value}, below the allowed minimum ${spec.min}`,
    });
  }
  if (spec.max !== undefined && value > spec.max) {
    violations.push({
      code: "COEFFICIENT_ABOVE_MAX",
      values: { coefficient, value, max: spec.max },
      message: `Coefficient '${coefficient}' is ${value}, above the allowed maximum ${spec.max}`,
    });
  }
  return violations;
}

function checkCoefficient(
  coefficient: string,
  value: number | number[],
  spec: CoefficientSpec,
): OutputSchemaViolation[] {
  if (spec.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return [
        {
          code: "COEFFICIENT_NOT_FINITE",
          values: { coefficient },
          message: `Coefficient '${coefficient}' must be a finite number`,
        },
      ];
    }
    return checkBounds(coefficient, value, spec);
  }

  const isIntegerArray = spec.type === "integer_array";
  if (!Array.isArray(value)) {
    return [
      {
        code: "COEFFICIENT_NOT_LIST",
        values: { coefficient },
        message: `Coefficient '${coefficient}' must be ${isIntegerArray ? "an integer" : "a number"} array`,
      },
    ];
  }
  if (value.length !== spec.length) {
    return [
      {
        code: "COEFFICIENT_WRONG_LENGTH",
        values: { coefficient, length: value.length, expected: spec.length },
        message: `Coefficient '${coefficient}' has ${value.length} entries, not exactly ${spec.length}`,
      },
    ];
  }

  return value.flatMap((entry, index): OutputSchemaViolation[] => {
    const label = `${coefficient}[${index}]`;
    if (!Number.isFinite(entry)) {
      return [
        {
          code: "COEFFICIENT_NOT_FINITE",
          values: { coefficient: label },
          message: `Coefficient '${label}' must be a finite number`,
        },
      ];
    }
    if (isIntegerArray && !Number.isInteger(entry)) {
      return [
        {
          code: "COEFFICIENT_NOT_INTEGER",
          values: { coefficient: label, value: entry },
          message: `Coefficient '${label}' is ${entry}, not an integer`,
        },
      ];
    }
    return checkBounds(label, entry, spec);
  });
}

export type CalibrationFamily = z.infer<typeof zCalibrationFamily>;
export type FirmwareRange = z.infer<typeof zFirmwareRange>;
export type ProvenFirmwareRange = z.infer<typeof zProvenFirmwareRange>;
export type CoefficientSpec = z.infer<typeof zCoefficientSpec>;
export type CalibrationOutputSchema = z.infer<typeof zCalibrationOutputSchema>;
export type CalibrationBlockStatus = z.infer<typeof zCalibrationBlockStatus>;
export type CalibrationBlock = z.infer<typeof zCalibrationBlock>;
export type CalibrationBlocks = z.infer<typeof zCalibrationBlocks>;
export type AppliedCalibrationBlocks = z.infer<typeof zAppliedCalibrationBlocks>;
export type CalibrationRunParams = z.infer<typeof zCalibrationRunParams>;
export type SkippedSeriesList = z.infer<typeof zSkippedSeriesList>;
export type RecordedBenchInstrument = z.infer<typeof zRecordedBenchInstrument>;
export type RecordedBenchInstrumentList = z.infer<typeof zRecordedBenchInstrumentList>;
export type RunDeclaredInstrument = z.infer<typeof zRunDeclaredInstrument>;
export type RunBenchInstrument = z.infer<typeof zRunBenchInstrument>;
export type RunBenchInstrumentList = z.infer<typeof zRunBenchInstrumentList>;
export type AmbitDeviceState = z.infer<typeof zAmbitDeviceState>;
export type CalibrationWriteResults = z.infer<typeof zCalibrationWriteResults>;
export type DeviceExchange = z.infer<typeof zDeviceExchange>;
export type CalibrationWriteExchanges = z.infer<typeof zCalibrationWriteExchanges>;
export type CalibrationWrite = z.infer<typeof zCalibrationWrite>;
export type CalibrationRunStatus = z.infer<typeof zCalibrationRunStatus>;
export type CalibrationInputSource = z.infer<typeof zCalibrationInputSource>;
export type CalibrationDefinition = z.infer<typeof zCalibrationDefinition>;
export type CalibrationDefinitionDetail = z.infer<typeof zCalibrationDefinitionDetail>;
export type CalibrationFit = z.infer<typeof zCalibrationFit>;
export type CalibrationDefinitionSummary = z.infer<typeof zCalibrationDefinitionSummary>;
export type CalibrationDefinitionVersion = z.infer<typeof zCalibrationDefinitionVersion>;
export type CalibrationDefinitionVersionSummary = z.infer<
  typeof zCalibrationDefinitionVersionSummary
>;
export type ListCalibrationDefinitionsQuery = z.infer<typeof zListCalibrationDefinitionsQuery>;
export type ListCalibrationDefinitionRunsQuery = z.infer<
  typeof zListCalibrationDefinitionRunsQuery
>;
export type CalibrationDefinitionRunsQuery = z.infer<typeof zCalibrationDefinitionRunsQuery>;
export type CalibrationVersionForFirmwareQuery = z.infer<
  typeof zCalibrationVersionForFirmwareQuery
>;
export type CreateCalibrationDefinitionBody = z.infer<typeof zCreateCalibrationDefinitionBody>;
export type UpdateCalibrationDefinitionBody = z.infer<typeof zUpdateCalibrationDefinitionBody>;
export type CalibrationRunPayload = z.infer<typeof zCalibrationRunPayload>;
export type CalibrationRun = z.infer<typeof zCalibrationRun>;
export type CalibrationRunDetail = z.infer<typeof zCalibrationRunDetail>;
export type CalibrationRunBlockSummary = z.infer<typeof zCalibrationRunBlockSummary>;
export type CalibrationDefinitionRun = z.infer<typeof zCalibrationDefinitionRun>;
export type CalibrationDefinitionRunPage = z.infer<typeof zCalibrationDefinitionRunPage>;
export type CalibrationDefinitionRunPoint = z.infer<typeof zCalibrationDefinitionRunPoint>;
export type CalibrationDefinitionRunChart = z.infer<typeof zCalibrationDefinitionRunChart>;
export type CreateCalibrationRunBody = z.infer<typeof zCreateCalibrationRunBody>;
export type UnitNameWrite = z.infer<typeof zUnitNameWrite>;
export type CreateExternalCalibrationRunBody = z.infer<typeof zCreateExternalCalibrationRunBody>;
export type ReportDeviceCalibrationWriteBody = z.infer<typeof zReportDeviceCalibrationWriteBody>;
export type DeviceCalibration = z.infer<typeof zDeviceCalibration>;
export type DeviceCalibrationSummary = z.infer<typeof zDeviceCalibrationSummary>;
export type ActiveCalibrationBlock = z.infer<typeof zActiveCalibrationBlock>;
export type ActiveDeviceCalibration = z.infer<typeof zActiveDeviceCalibration>;
