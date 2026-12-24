import { describe, expect, it } from "vitest";

import { MAX_PROCEDURE_STEPS, MAX_RIG_INSTRUMENTS } from "./iot-calibration-procedure.schema.ts";
import {
  BLOCK_REPLIES_MAX_CHARS,
  MAX_PAYLOAD_SERIES,
  MAX_SERIES_CELL_TEXT,
  zCalibrationBlocks,
  zCalibrationDefinitionRun,
  zCalibrationOutputSchema,
  zCalibrationRunDetail,
  zCalibrationRunParams,
  zCalibrationRunPayload,
  zAmbitDeviceState,
  zCalibrationDefinitionVersionPathParam,
  zCalibrationVersionForFirmwareQuery,
  zCreateCalibrationRunBody,
  zCreateExternalCalibrationRunBody,
  zDeviceCalibration,
  zDeviceCalibrationSummary,
  zFirmwareVersion,
  zListCalibrationDefinitionRunsQuery,
  zListCalibrationDefinitionsQuery,
  zReportedFirmwareVersion,
  zReportDeviceCalibrationWriteBody,
  serialsMatch,
} from "./iot-calibration.schema.ts";

describe("zCalibrationRunPayload", () => {
  it("accepts the Ambit bench payload shape", () => {
    const result = zCalibrationRunPayload.safeParse({
      par_sweep: [
        { stimulus: 0.8, par_raw: 148.2, par_ref: 176.4 },
        { stimulus: 0.0, par_raw: 1.1, par_ref: 1.3 },
      ],
      adpd_baseline: [{ channels: [1021, 987, 1103, 954, 1200, 1015] }],
    });
    expect(result.success).toBe(true);
  });

  it("accepts compound sweep setpoints in the stimulus column", () => {
    const result = zCalibrationRunPayload.safeParse({
      vwc_curve: [
        { stimulus: { medium: "sand", condition: "air_dry" }, vwc_raw: 0.03 },
        { stimulus: { medium: "sand", condition: "saturated" }, vwc_raw: 0.41 },
      ],
    });
    expect(result.success).toBe(true);
  });

  // The bound follows the procedure's: every step may record a series and its retaken
  // companion, so a procedure the contract accepted must never be refused at submit.
  it("holds a series and a retaken companion for every step a procedure may declare", () => {
    const series: Record<string, { value: number }[]> = {};
    for (let index = 0; index < MAX_PROCEDURE_STEPS; index++) {
      series[`series_${index}`] = [{ value: index }];
      series[`series_${index}_retaken`] = [{ value: index }];
    }
    expect(Object.keys(series)).toHaveLength(MAX_PAYLOAD_SERIES);
    expect(zCalibrationRunPayload.safeParse(series).success).toBe(true);
  });

  it("rejects one series beyond that", () => {
    const series = Object.fromEntries(
      Array.from({ length: MAX_PAYLOAD_SERIES + 1 }, (_, i) => [`series_${i}`, [{ value: i }]]),
    );
    expect(zCalibrationRunPayload.safeParse(series).success).toBe(false);
  });

  // A structured device reply travels as text; a protocol envelope is tens of kilobytes.
  it("holds a structured reply as text up to the cell cap, and no further", () => {
    const cell = (length: number) => ({ reading: [{ reply: "x".repeat(length) }] });
    expect(zCalibrationRunPayload.safeParse(cell(MAX_SERIES_CELL_TEXT)).success).toBe(true);
    expect(zCalibrationRunPayload.safeParse(cell(MAX_SERIES_CELL_TEXT + 1)).success).toBe(false);
  });

  it("rejects nested-object cells outside the compound-setpoint shape", () => {
    const result = zCalibrationRunPayload.safeParse({
      par_sweep: [{ stimulus: { nested: { too: "deep" } } }],
    });
    expect(result.success).toBe(false);
  });
});

describe("zCalibrationOutputSchema", () => {
  it("accepts the Ambit output schema", () => {
    const result = zCalibrationOutputSchema.safeParse({
      blocks: {
        par: { spec: { type: "number", min: 0.05, max: 100.0 } },
        led: { act: { type: "number", min: 0.01, max: 1.0 } },
        baseline: { channels: { type: "integer_array", length: 6, min: 0, max: 16_777_215 } },
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects an empty blocks object", () => {
    expect(zCalibrationOutputSchema.safeParse({ blocks: {} }).success).toBe(false);
  });

  // A block with nothing in it computes nothing, passes review, and applies an empty write.
  it("rejects a block that declares no coefficient", () => {
    expect(zCalibrationOutputSchema.safeParse({ blocks: { par: {} } }).success).toBe(false);
  });

  // Bounds the wrong way round would refuse every value a fit could produce.
  it("rejects a coefficient whose min exceeds its max", () => {
    const schema = (spec: Record<string, unknown>) => ({ blocks: { par: { slope: spec } } });
    expect(
      zCalibrationOutputSchema.safeParse(schema({ type: "number", min: 2, max: 1 })).success,
    ).toBe(false);
    expect(
      zCalibrationOutputSchema.safeParse(
        schema({ type: "integer_array", length: 6, min: 10, max: 0 }),
      ).success,
    ).toBe(false);
    expect(
      zCalibrationOutputSchema.safeParse(schema({ type: "number", min: 1, max: 1 })).success,
    ).toBe(true);
  });

  // A spectral sensor holds one coefficient per channel, fractional and signed.
  it("accepts a number array coefficient with per-entry bounds", () => {
    const result = zCalibrationOutputSchema.safeParse({
      blocks: {
        spec: { channel_coefficients: { type: "number_array", length: 10, min: -1, max: 1 } },
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects a number array without a length", () => {
    const result = zCalibrationOutputSchema.safeParse({
      blocks: { spec: { channel_coefficients: { type: "number_array" } } },
    });
    expect(result.success).toBe(false);
  });
});

describe("zCalibrationBlocks", () => {
  it("accepts a pass-through block with no fit", () => {
    const result = zCalibrationBlocks.safeParse({
      baseline: {
        status: "computed",
        coefficients: { channels: [1021, 987, 1103, 954, 1200, 1015] },
      },
    });
    expect(result.success).toBe(true);
  });

  it("accepts a fitted block with quality record", () => {
    const result = zCalibrationBlocks.safeParse({
      par: {
        status: "computed",
        coefficients: { spec: 1.1893 },
        fit: { x: [148.2], y: [176.4] },
        quality: { passed: true, r2: 0.9994 },
      },
    });
    expect(result.success).toBe(true);
  });

  it("accepts a block whose coefficient is an array of fractional numbers", () => {
    const result = zCalibrationBlocks.safeParse({
      spec: {
        status: "computed",
        coefficients: { channel_coefficients: [0.00785574, 0.00343847, -0.000739113] },
      },
    });
    expect(result.success).toBe(true);
  });

  // NaN and infinity cannot cross JSON; a block carrying one is a script fault, not data.
  it("rejects a non-finite coefficient", () => {
    const result = zCalibrationBlocks.safeParse({
      par: { status: "computed", coefficients: { spec: Number.POSITIVE_INFINITY } },
    });
    expect(result.success).toBe(false);
  });

  // The bench session the all-or-nothing model could not express: one gain
  // fitted, one attempted and failed QC, one never attempted.
  it("accepts a partial session of computed, rejected, and skipped blocks", () => {
    const result = zCalibrationBlocks.safeParse({
      par: { status: "computed", coefficients: { spec: 1.1893 }, quality: { passed: true } },
      led: {
        status: "rejected",
        quality: { passed: false, reasons: ["R-squared must be at least 0.99"] },
        reason: "fit failed its quality gates",
      },
      baseline: { status: "skipped", reason: "dark fixture not confirmed" },
    });
    expect(result.success).toBe(true);
  });

  it("rejects a computed block with no coefficients", () => {
    const result = zCalibrationBlocks.safeParse({
      par: { status: "computed", quality: { passed: true } },
    });
    expect(result.success).toBe(false);
  });

  it("rejects a skipped block that still carries coefficients", () => {
    const result = zCalibrationBlocks.safeParse({
      par: { status: "skipped", coefficients: { spec: 1.1893 }, reason: "no reference" },
    });
    expect(result.success).toBe(false);
  });

  // A script, or a bench posting its own blocks, could otherwise put megabytes
  // into a row that every run listing reads.
  it("rejects a fit record past the byte cap", () => {
    const result = zCalibrationBlocks.safeParse({
      par: {
        status: "computed",
        coefficients: { spec: 1.1893 },
        fit: { points: Array.from({ length: 10_000 }, () => 1.234567) },
      },
    });
    expect(result.success).toBe(false);
  });

  it("keeps a fit record a real bench session produces", () => {
    const result = zCalibrationBlocks.safeParse({
      par: {
        status: "computed",
        coefficients: { spec: 1.1893 },
        fit: {
          r_squared: 0.9987,
          points: [
            [402.12, 420],
            [142.92, 150],
          ],
        },
        quality: { passed: true, reasons: [] },
      },
    });
    expect(result.success).toBe(true);
  });
});

describe("zFirmwareVersion", () => {
  // Families disagree on shape: Ambit reports three parts, MiniPAR two.
  it("accepts the versions devices actually report", () => {
    expect(zFirmwareVersion.safeParse("1.1.3").success).toBe(true);
    expect(zFirmwareVersion.safeParse("1.03").success).toBe(true);
    expect(zFirmwareVersion.safeParse("12.0.7").success).toBe(true);
  });

  it("rejects a bare number, a fourth part, and a prefix", () => {
    expect(zFirmwareVersion.safeParse("1").success).toBe(false);
    expect(zFirmwareVersion.safeParse("1.2.3.4").success).toBe(false);
    expect(zFirmwareVersion.safeParse("v1.2.3").success).toBe(false);
    expect(zFirmwareVersion.safeParse("1.1.3-rc1").success).toBe(false);
  });

  // The definition column is varchar(32); a version the contract accepted must store.
  it("rejects a version longer than the column that stores it", () => {
    expect(zFirmwareVersion.safeParse(`1.${"2".repeat(40)}`).success).toBe(false);
  });
});

describe("zReportedFirmwareVersion", () => {
  // A floor is declared clean; what a device answers is not, and the run is recorded
  // against the version it gave rather than against nothing.
  it("accepts the release suffix a device appends", () => {
    expect(zReportedFirmwareVersion.safeParse("1.1.3-rc2").success).toBe(true);
    expect(zReportedFirmwareVersion.safeParse("1.03+build7").success).toBe(true);
    expect(zReportedFirmwareVersion.safeParse("1.1.3").success).toBe(true);
  });

  it("still refuses what is not a version at all", () => {
    expect(zReportedFirmwareVersion.safeParse("v1.2.3").success).toBe(false);
    expect(zReportedFirmwareVersion.safeParse("1").success).toBe(false);
    expect(zReportedFirmwareVersion.safeParse("1.2.3-").success).toBe(false);
    expect(zReportedFirmwareVersion.safeParse("").success).toBe(false);
  });

  // A suffix cannot buy a version more room than a declared floor gets.
  it("rejects a version longer than the contract allows", () => {
    expect(zReportedFirmwareVersion.safeParse(`1.2.3-${"a".repeat(40)}`).success).toBe(false);
  });
});

describe("zAmbitDeviceState", () => {
  const state = {
    family: "ambit",
    mac: "f5e4d3c2b1a0",
    firmwareVersion: "1.1.3",
    name: "Ambit 01",
    coefficients: { spec: 1.1893, act: 0.2412 },
    actinicCurve: { "50": 983 },
    baseline: [1021, 987, 1103, 954, 1200, 1015],
    spectralCalibration: { reported: false },
    isComplete: false,
  };

  it("reads an Ambit's stored configuration", () => {
    expect(zAmbitDeviceState.safeParse(state).success).toBe(true);
  });

  it("reads the spectral calibration where the firmware reported one", () => {
    const reported = {
      ...state,
      spectralCalibration: { reported: true, values: { spec_offset: [0, 1], par_slope: 1.05 } },
    };
    expect(zAmbitDeviceState.safeParse(reported).success).toBe(true);
  });

  // Another family's info stays a plain record, shown as it is today.
  it("does not read another family's identity reply", () => {
    expect(zAmbitDeviceState.safeParse({ helloReply: "MiniPAR,1.1,1.03" }).success).toBe(false);
  });

  // Ten channels per vector at the nine significant digits the firmware prints.
  it("fits the run's device info cap with every field at full width", () => {
    const channels = Array.from({ length: 10 }, () => -0.123456789);
    const full = {
      ...state,
      mlxCoefficients: Array.from({ length: 14 }, () => -2147483648),
      spectralCalibration: {
        reported: true,
        values: {
          spec_offset: channels,
          spec_sens: channels,
          par_weight: channels,
          par_slope: -0.123456789,
          par_intercept: -0.123456789,
        },
      },
    };
    const result = zCreateCalibrationRunBody.safeParse({
      deviceId: "11111111-1111-4111-8111-111111111111",
      definitionId: "22222222-2222-4222-8222-222222222222",
      payload: {},
      preInfo: full,
    });
    expect(result.success).toBe(true);
  });
});

describe("zCreateCalibrationRunBody", () => {
  const body = (preInfo: Record<string, unknown>) => ({
    deviceId: "11111111-1111-4111-8111-111111111111",
    definitionId: "22222222-2222-4222-8222-222222222222",
    payload: { par_sweep: [{ stimulus: "bright", par_raw: 420, par_ref: 402.12 }] },
    preInfo,
  });

  it("keeps a device's identity reply whole", () => {
    const result = zCreateCalibrationRunBody.safeParse(
      body({ helloReply: "MiniPAR,1.1,1.03", sensor_id: "AA:BB:CC:DD:EE:FF" }),
    );
    expect(result.success).toBe(true);
  });

  // The record is read on every run listing; it is a note, not a dump store.
  it("refuses device info beyond the size cap", () => {
    const result = zCreateCalibrationRunBody.safeParse(body({ dump: "x".repeat(20_000) }));
    expect(result.success).toBe(false);
  });

  it("carries the identifier the unit announced, when its firmware names one", () => {
    const result = zCreateCalibrationRunBody.safeParse({
      ...body({}),
      reportedSerial: " a4cf12aa93b0 ",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.reportedSerial).toBe("a4cf12aa93b0");
    }
  });

  // A missing series is mute; the step the bench could not run says why it is missing.
  it("carries the optional steps the bench skipped, with their reasons", () => {
    const result = zCreateCalibrationRunBody.safeParse({
      ...body({}),
      skippedSeries: [{ series: "led_sweep", reason: 'instrument "emit_ref" is not connected' }],
    });
    expect(result.success).toBe(true);
  });

  it("carries run settings as numbers, text and true or false", () => {
    const result = zCreateCalibrationRunBody.safeParse({
      ...body({}),
      params: { lamp_output: 1523.456789, fixture_id: "FX-07", dark_corrected: true },
    });
    expect(result.success).toBe(true);
  });

  it("refuses run settings beyond the size cap", () => {
    const params = Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => [`setting_${index}`, "x".repeat(500)]),
    );

    const result = zCreateCalibrationRunBody.safeParse({ ...body({}), params });
    expect(result.success).toBe(false);
  });

  it("counts the size cap in UTF-8 bytes, not characters", () => {
    const params = Object.fromEntries(
      Array.from({ length: 16 }, (_, index) => [`s${index}`, "漢".repeat(500)]),
    );

    const result = zCreateCalibrationRunBody.safeParse({ ...body({}), params });
    expect(result.success).toBe(false);
  });

  it("refuses more run settings than the cap", () => {
    const params = Object.fromEntries(
      Array.from({ length: 65 }, (_, index) => [`setting_${index}`, index]),
    );

    const result = zCreateCalibrationRunBody.safeParse({ ...body({}), params });
    expect(result.success).toBe(false);
  });

  it("refuses a run setting with an empty or overlong name", () => {
    const empty = zCreateCalibrationRunBody.safeParse({ ...body({}), params: { "": 1 } });
    const overlong = zCreateCalibrationRunBody.safeParse({
      ...body({}),
      params: { ["x".repeat(65)]: 1 },
    });

    expect(empty.success).toBe(false);
    expect(overlong.success).toBe(false);
  });

  describe("bench instruments", () => {
    const lamp = {
      role: "lamp",
      connected: true,
      model: "kiprim-dc",
      identityLine: "KIPRIM,DC310S,25011669,FV:V5.2.0",
      acceptedByOperator: false,
    };

    it("carries each role with what its unit answered, and a role the run went without", () => {
      const instruments = [
        lamp,
        {
          role: "par_ref",
          connected: true,
          model: "minipar-reference",
          identityLine: "MiniPAR,1.1,1.05 | NoName",
          acceptedByOperator: true,
        },
        { role: "emit_ref", connected: false },
      ];

      const result = zCreateCalibrationRunBody.safeParse({ ...body({}), instruments });

      expect(result.success).toBe(true);
      expect(result.data?.instruments).toEqual(instruments);
    });

    it("carries the declared instrument revision a role connected", () => {
      const instruments = [
        {
          ...lamp,
          model: "declared:6f1f6c2e-0d5c-4f3e-9a51-3f3a2b1c0d9e",
          identityLine: "RIGOL TECHNOLOGIES,DP832,DP8B123",
          declaration: { id: "6f1f6c2e-0d5c-4f3e-9a51-3f3a2b1c0d9e", revision: 3 },
        },
      ];

      const result = zCreateCalibrationRunBody.safeParse({ ...body({}), instruments });

      expect(result.success).toBe(true);
      expect(result.data?.instruments).toEqual(instruments);
    });

    it("carries a serial once the unit reports one", () => {
      const instruments = [{ ...lamp, serial: "25011669" }];

      const result = zCreateCalibrationRunBody.safeParse({ ...body({}), instruments });

      expect(result.success).toBe(true);
      expect(result.data?.instruments).toEqual(instruments);
    });

    it("refuses a connected role without its identity line", () => {
      const { identityLine: _identityLine, ...withoutLine } = lamp;

      const result = zCreateCalibrationRunBody.safeParse({
        ...body({}),
        instruments: [withoutLine],
      });

      expect(result.success).toBe(false);
    });

    it("refuses an identity line beyond the size cap", () => {
      const result = zCreateCalibrationRunBody.safeParse({
        ...body({}),
        instruments: [{ ...lamp, identityLine: "x".repeat(1025) }],
      });

      expect(result.success).toBe(false);
    });

    it("refuses more instruments than a rig can declare", () => {
      const result = zCreateCalibrationRunBody.safeParse({
        ...body({}),
        instruments: Array.from({ length: MAX_RIG_INSTRUMENTS + 1 }, (_, index) => ({
          role: `ref_${index}`,
          connected: false,
        })),
      });

      expect(result.success).toBe(false);
    });
  });

  describe("unit name", () => {
    it("carries the name before and after the write", () => {
      const unitName = { before: "AmbitV003", after: "Ambit 07" };

      const result = zCreateCalibrationRunBody.safeParse({ ...body({}), unitName });

      expect(result.data?.unitName).toEqual(unitName);
    });

    it("carries a unit that reported no name before the write", () => {
      const result = zCreateCalibrationRunBody.safeParse({
        ...body({}),
        unitName: { before: null, after: "Ambit 07" },
      });

      expect(result.success).toBe(true);
    });

    it("refuses a write without the name read back", () => {
      const result = zCreateCalibrationRunBody.safeParse({
        ...body({}),
        unitName: { before: "AmbitV003" },
      });

      expect(result.success).toBe(false);
    });
  });
});

describe("zCreateExternalCalibrationRunBody", () => {
  const body = (params: Record<string, unknown>) => ({
    deviceId: "11111111-1111-4111-8111-111111111111",
    definitionId: "22222222-2222-4222-8222-222222222222",
    blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
    params,
  });

  it("carries run settings an external bench sends", () => {
    const result = zCreateExternalCalibrationRunBody.safeParse(body({ fixture_id: "FX-07" }));
    expect(result.success).toBe(true);
  });

  it("refuses run settings beyond the size cap", () => {
    const params = Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => [`setting_${index}`, "x".repeat(500)]),
    );

    const result = zCreateExternalCalibrationRunBody.safeParse(body(params));
    expect(result.success).toBe(false);
  });

  it("counts the size cap in UTF-8 bytes, not characters", () => {
    const params = Object.fromEntries(
      Array.from({ length: 16 }, (_, index) => [`s${index}`, "漢".repeat(500)]),
    );

    const result = zCreateExternalCalibrationRunBody.safeParse(body(params));
    expect(result.success).toBe(false);
  });

  it("refuses a run setting with an overlong name", () => {
    const result = zCreateExternalCalibrationRunBody.safeParse(body({ ["x".repeat(65)]: 1 }));
    expect(result.success).toBe(false);
  });
});

// Stored rows are parsed with the read shape; a cap there would fail every read of an older run.
describe("zCalibrationRunParams", () => {
  it("reads back stored run settings of any size", () => {
    const params = Object.fromEntries(
      Array.from({ length: 65 }, (_, index) => [`setting_${index}`, "x".repeat(500)]),
    );

    expect(zCalibrationRunParams.safeParse(params).success).toBe(true);
  });
});

describe("zCalibrationRunDetail", () => {
  const run = {
    id: "44444444-4444-4444-8444-444444444444",
    definitionId: "22222222-2222-4222-8222-222222222222",
    definitionVersion: 1,
    definitionVersionId: "66666666-6666-4666-8666-666666666666",
    deviceId: "11111111-1111-4111-8111-111111111111",
    requestedBy: "55555555-5555-4555-8555-555555555555",
    inputSource: "bench_wizard",
    status: "approved",
    blocks: null,
    skippedSeries: null,
    instruments: null,
    preInfo: null,
    postInfo: null,
    firmwareVersion: null,
    errorMessage: null,
    reviewedBy: "77777777-7777-4777-8777-777777777777",
    reviewedAt: "2026-09-01T10:05:00.000Z",
    finishedAt: "2026-09-01T10:00:05.000Z",
    unitName: null,
    sittingId: null,
    createdAt: "2026-09-01T10:00:00.000Z",
    updatedAt: "2026-09-01T10:05:00.000Z",
    payload: null,
    params: null,
    requestedByName: "Ada Bench",
    reviewedByName: "Lin Reviewer",
  };

  it("names who ran the run and who reviewed it", () => {
    const result = zCalibrationRunDetail.safeParse(run);

    expect(result.data?.requestedByName).toBe("Ada Bench");
    expect(result.data?.reviewedByName).toBe("Lin Reviewer");
  });

  it("carries no reviewer name for a run nobody has reviewed", () => {
    const result = zCalibrationRunDetail.safeParse({
      ...run,
      status: "computed",
      reviewedBy: null,
      reviewedAt: null,
      reviewedByName: null,
    });

    expect(result.data?.reviewedByName).toBeNull();
  });

  it("refuses a run detail that leaves the names out", () => {
    const { requestedByName: _requested, reviewedByName: _reviewed, ...withoutNames } = run;

    expect(zCalibrationRunDetail.safeParse(withoutNames).success).toBe(false);
  });
});

describe("zCalibrationDefinitionRun", () => {
  const run = {
    id: "44444444-4444-4444-8444-444444444444",
    definitionId: "22222222-2222-4222-8222-222222222222",
    definitionVersion: 1,
    definitionVersionId: "66666666-6666-4666-8666-666666666666",
    deviceId: "11111111-1111-4111-8111-111111111111",
    deviceName: "MiniPAR 01",
    status: "approved",
    requestedBy: "55555555-5555-4555-8555-555555555555",
    requestedByName: "Ada Bench",
    reviewedBy: "77777777-7777-4777-8777-777777777777",
    reviewedByName: "Lin Reviewer",
    reviewedAt: "2026-09-01T10:05:00.000Z",
    finishedAt: "2026-09-01T10:00:05.000Z",
    createdAt: "2026-09-01T10:00:00.000Z",
    blocks: {
      par: { status: "computed", coefficients: { slope: 0.96, intercept: -1.08 }, r2: 0.9998 },
      gain: { status: "skipped", coefficients: null, r2: null },
    },
    instruments: [{ role: "lamp", connected: false }],
    writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
  };

  it("carries each block's coefficients and R², and a block with neither", () => {
    const result = zCalibrationDefinitionRun.safeParse(run);

    expect(result.data?.blocks).toEqual(run.blocks);
  });

  it("carries a test run, which has no version", () => {
    const result = zCalibrationDefinitionRun.safeParse({
      ...run,
      definitionVersion: null,
      definitionVersionId: null,
    });

    expect(result.data?.definitionVersion).toBeNull();
  });

  it("drops readings sent with a run", () => {
    const result = zCalibrationDefinitionRun.safeParse({ ...run, payload: { par_sweep: [] } });

    expect(result.data).not.toHaveProperty("payload");
  });
});

describe("zCreateCalibrationRunBody's version", () => {
  const body = {
    deviceId: "11111111-1111-4111-8111-111111111111",
    definitionId: "22222222-2222-4222-8222-222222222222",
    payload: { par_sweep: [{ par_raw: 420 }] },
  };

  it("carries the number the version route picked", () => {
    expect(
      zCreateCalibrationRunBody.parse({ ...body, definitionVersion: 2 }).definitionVersion,
    ).toBe(2);
  });

  it("leaves the number out of a body that names none", () => {
    expect(zCreateCalibrationRunBody.parse(body)).not.toHaveProperty("definitionVersion");
  });

  it("refuses a number that names no version", () => {
    expect(zCreateCalibrationRunBody.safeParse({ ...body, definitionVersion: 0 }).success).toBe(
      false,
    );
  });
});

describe("zCalibrationDefinitionVersionPathParam", () => {
  const definitionId = "22222222-2222-4222-8222-222222222222";

  it("reads the version number from its path text", () => {
    expect(zCalibrationDefinitionVersionPathParam.parse({ definitionId, version: "2" })).toEqual({
      definitionId,
      version: 2,
    });
  });

  it("refuses a version that is not a positive whole number", () => {
    expect(
      zCalibrationDefinitionVersionPathParam.safeParse({ definitionId, version: "0" }).success,
    ).toBe(false);
    expect(
      zCalibrationDefinitionVersionPathParam.safeParse({ definitionId, version: "v2" }).success,
    ).toBe(false);
  });
});

describe("zCalibrationVersionForFirmwareQuery", () => {
  const definitionId = "22222222-2222-4222-8222-222222222222";

  it("takes the firmware as the unit reported it, suffix and all", () => {
    expect(
      zCalibrationVersionForFirmwareQuery.parse({ definitionId, firmware: "1.06-rc2" }).firmware,
    ).toBe("1.06-rc2");
  });

  it("asks for no firmware before the unit has answered", () => {
    expect(zCalibrationVersionForFirmwareQuery.parse({ definitionId })).toEqual({ definitionId });
  });

  it("reads from its query string text that the unit reported no firmware", () => {
    expect(
      zCalibrationVersionForFirmwareQuery.parse({ definitionId, firmwareUnreported: "true" }),
    ).toEqual({ definitionId, firmwareUnreported: true });
  });

  it("refuses a firmware that is not a version", () => {
    expect(
      zCalibrationVersionForFirmwareQuery.safeParse({ definitionId, firmware: "latest" }).success,
    ).toBe(false);
  });
});

describe("zListCalibrationDefinitionsQuery", () => {
  it("reads the released filter from its query string text", () => {
    expect(zListCalibrationDefinitionsQuery.parse({ released: "true" })).toEqual({
      released: true,
    });
    expect(zListCalibrationDefinitionsQuery.parse({ released: "false" })).toEqual({
      released: false,
    });
  });

  it("leaves the filter out when it is not asked for", () => {
    expect(zListCalibrationDefinitionsQuery.parse({})).toEqual({});
  });

  it("takes a unit's firmware as the version route does", () => {
    expect(zListCalibrationDefinitionsQuery.parse({ firmware: "1.06-rc2" })).toEqual({
      firmware: "1.06-rc2",
    });
    expect(zListCalibrationDefinitionsQuery.parse({ firmwareUnreported: "true" })).toEqual({
      firmwareUnreported: true,
    });
    expect(zListCalibrationDefinitionsQuery.safeParse({ firmware: "latest" }).success).toBe(false);
  });
});

describe("zListCalibrationDefinitionRunsQuery", () => {
  const definitionId = "22222222-2222-4222-8222-222222222222";

  it("reads the page and the test runs from their query string text", () => {
    expect(
      zListCalibrationDefinitionRunsQuery.parse({
        definitionId,
        page: "2",
        pageSize: "50",
        testRuns: "true",
      }),
    ).toEqual({ definitionId, page: 2, pageSize: 50, testRuns: true });
  });

  it("refuses a page of more than a hundred runs", () => {
    expect(
      zListCalibrationDefinitionRunsQuery.safeParse({ definitionId, pageSize: "101" }).success,
    ).toBe(false);
  });
});

describe("serialsMatch", () => {
  // An Ambit prints its MAC as twelve hex digits; a registrar may have typed it with colons.
  it("matches a serial however its separators and case were written", () => {
    expect(serialsMatch("a4cf12aa93b0", "A4:CF:12:AA:93:B0", "ambit")).toBe(true);
    expect(serialsMatch("MSQ-0042", "msq0042", "multispeq")).toBe(true);
  });

  it("refuses a different unit, and an identifier that says nothing", () => {
    expect(serialsMatch("a4cf12aa93b0", "a4cf12aa93b1", "ambit")).toBe(false);
    expect(serialsMatch("--", "a4cf12aa93b0", "ambit")).toBe(false);
  });

  describe("a MultispeQ registered under its full Bluetooth address", () => {
    const ADDRESS = "A0:B1:C2:D3:E4:F5";

    it("matches the four bytes it reports over USB at either end of the address", () => {
      expect(serialsMatch("a0:b1:c2:d3", ADDRESS, "multispeq")).toBe(true);
      expect(serialsMatch("C2D3E4F5", ADDRESS, "multispeq")).toBe(true);
    });

    // A phone reads the whole address over Bluetooth.
    it("matches the whole address, as any serial matches", () => {
      expect(serialsMatch("a0b1c2d3e4f5", ADDRESS, "multispeq")).toBe(true);
    });

    it("refuses four bytes that fit neither end", () => {
      expect(serialsMatch("b1:c2:d3:e4", ADDRESS, "multispeq")).toBe(false);
    });

    it("holds four bytes to the whole serial in any other family", () => {
      expect(serialsMatch("a0:b1:c2:d3", ADDRESS, "ambit")).toBe(false);
    });
  });
});

describe("zReportDeviceCalibrationWriteBody", () => {
  const calibrationId = "33333333-3333-4333-8333-333333333333";
  const writeId = "77777777-7777-4777-8777-777777777777";
  const exchanges = {
    par: [
      { command: "set_spec, 1.1893", reply: null },
      { command: "reboot", reply: "FW: 1.1.3" },
    ],
  };

  /** One block whose replies hold this many characters together, split over two replies. */
  function reportWithReplies(characters: number) {
    const first = Math.floor(characters / 2);
    return {
      calibrationId,
      writeId,
      writeResults: { par: { verified: true } },
      exchanges: {
        par: [
          { command: "cal_par_slope,0.96", reply: "x".repeat(first) },
          { command: "get_cal_par", reply: "x".repeat(characters - first) },
        ],
      },
    };
  }

  it("records what each block's write came to", () => {
    const result = zReportDeviceCalibrationWriteBody.safeParse({
      calibrationId,
      writeId,
      writeResults: { par: { verified: true } },
      exchanges,
      reportedSerial: "a4cf12aa93b0",
    });
    expect(result.data?.exchanges).toEqual(exchanges);
  });

  it("refuses a report without the commands it sent", () => {
    const result = zReportDeviceCalibrationWriteBody.safeParse({
      calibrationId,
      writeId,
      writeResults: { par: { verified: true } },
    });
    expect(result.success).toBe(false);
  });

  it("takes a block whose replies hold exactly the cap", () => {
    const result = zReportDeviceCalibrationWriteBody.safeParse(
      reportWithReplies(BLOCK_REPLIES_MAX_CHARS),
    );
    expect(result.success).toBe(true);
  });

  it("refuses a block whose replies go one character over the cap", () => {
    const result = zReportDeviceCalibrationWriteBody.safeParse(
      reportWithReplies(BLOCK_REPLIES_MAX_CHARS + 1),
    );
    expect(result.success).toBe(false);
  });

  it("keeps a refused command's error beside a null reply", () => {
    const refused = {
      par: [
        { command: "get_cal_par", reply: null, error: "MiniPAR replied error:unknown_command" },
      ],
    };
    const result = zReportDeviceCalibrationWriteBody.safeParse({
      calibrationId,
      writeId,
      writeResults: { par: { verified: true } },
      exchanges: refused,
    });
    expect(result.data?.exchanges).toEqual(refused);
  });

  it("counts a block's errors toward the cap with its replies", () => {
    const atCap = reportWithReplies(BLOCK_REPLIES_MAX_CHARS - 1);
    const withError = {
      ...atCap,
      exchanges: {
        par: [...atCap.exchanges.par, { command: "set_spec, 1.1893", reply: null, error: "xy" }],
      },
    };
    expect(zReportDeviceCalibrationWriteBody.safeParse(withError).success).toBe(false);
  });

  // An empty report would still stamp the calibration as written to the device.
  it("refuses a report that confirms no block at all", () => {
    const result = zReportDeviceCalibrationWriteBody.safeParse({
      calibrationId,
      writeId,
      writeResults: {},
      exchanges: {},
    });
    expect(result.success).toBe(false);
  });

  // Without it a retried report could not be told from a second write to the unit.
  it("refuses a report that does not name its write", () => {
    const result = zReportDeviceCalibrationWriteBody.safeParse({
      calibrationId,
      writeResults: { par: { verified: true } },
      exchanges,
    });
    expect(result.success).toBe(false);
  });
});

describe("zDeviceCalibration", () => {
  const calibration = {
    id: "33333333-3333-4333-8333-333333333333",
    deviceId: "11111111-1111-4111-8111-111111111111",
    runId: "44444444-4444-4444-8444-444444444444",
    blocks: { par: { coefficients: { slope: 0.96, intercept: -1.08 } } },
    approvedBy: "55555555-5555-4555-8555-555555555555",
    validFrom: "2026-09-01T10:05:00.000Z",
    supersededAt: null,
    blockSupersededAt: { par: null },
    writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
    writeResults: { par: { verified: true } },
    writes: [
      {
        id: "66666666-6666-4666-8666-666666666666",
        reportedAt: "2026-09-01T10:06:00.000Z",
        reportedBy: "55555555-5555-4555-8555-555555555555",
        reportedByName: "Ada Bench",
        reportedSerial: null,
        results: { par: { verified: true } },
        exchanges: { par: [{ command: "cal_par_slope,0.96", reply: "0.96" }] },
      },
    ],
    blockWrittenAt: { par: "2026-09-01T10:06:00.000Z" },
    verification: null,
    createdAt: "2026-09-01T10:05:00.000Z",
    updatedAt: "2026-09-01T10:06:00.000Z",
  };

  it("carries the serial the written unit reported", () => {
    const result = zDeviceCalibration.safeParse({ ...calibration, writtenSerial: "a4cf12aa93b0" });
    expect(result.data?.writtenSerial).toBe("a4cf12aa93b0");
  });

  it("carries null for a unit that reported none", () => {
    const result = zDeviceCalibration.safeParse({ ...calibration, writtenSerial: null });
    expect(result.success).toBe(true);
  });

  it("drops what the unit printed from a calibration in its device's history", () => {
    const result = zDeviceCalibrationSummary.safeParse({ ...calibration, writtenSerial: null });

    const { exchanges: _exchanges, ...write } = calibration.writes[0];
    expect(result.data?.writes).toEqual([write]);
  });

  it("refuses a calibration that leaves the field out", () => {
    expect(zDeviceCalibration.safeParse(calibration).success).toBe(false);
  });

  it("carries a backfilled write with no reporting person", () => {
    const backfilled = { ...calibration.writes[0], reportedBy: null, reportedByName: null };
    const result = zDeviceCalibration.safeParse({
      ...calibration,
      writtenSerial: null,
      writes: [backfilled],
    });

    expect(result.data?.writes).toEqual([backfilled]);
  });

  it("names who reported each write", () => {
    const result = zDeviceCalibration.safeParse({ ...calibration, writtenSerial: null });

    expect(result.data?.writes[0].reportedByName).toBe("Ada Bench");
  });

  it("carries a write recorded before reports kept commands as missing, not as none", () => {
    const earlier = { ...calibration.writes[0], exchanges: null };
    const result = zDeviceCalibration.safeParse({
      ...calibration,
      writtenSerial: null,
      writes: [earlier],
    });

    expect(result.data?.writes[0].exchanges).toBeNull();
  });

  it("carries a block no report has verified yet as null", () => {
    const result = zDeviceCalibration.safeParse({
      ...calibration,
      writtenSerial: null,
      writtenToDeviceAt: null,
      blockWrittenAt: { par: null },
    });

    expect(result.data?.blockWrittenAt).toEqual({ par: null });
  });

  it("refuses a calibration without its write log", () => {
    const { writes: _writes, ...withoutWrites } = calibration;

    expect(zDeviceCalibration.safeParse({ ...withoutWrites, writtenSerial: null }).success).toBe(
      false,
    );
  });

  it("refuses a write entry whose reporter is not a user id", () => {
    const result = zDeviceCalibration.safeParse({
      ...calibration,
      writtenSerial: null,
      writes: [{ ...calibration.writes[0], reportedBy: "operator" }],
    });

    expect(result.success).toBe(false);
  });
});
