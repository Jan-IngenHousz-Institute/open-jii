import {
  createCalibrationDefinitionRun,
  createCalibrationDefinitionRunPoint,
} from "@/test/factories";
import Papa from "papaparse";
import { describe, expect, it } from "vitest";

import type {
  CalibrationDefinitionRun,
  CalibrationDefinitionRunPoint,
  RunBenchInstrument,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationRunComparison } from "./calibration-run-comparison";

const t = (key: string, options?: Record<string, unknown>) =>
  options === undefined ? key : `${key}:${Object.values(options).map(String).join(":")}`;

const LAMP: RunBenchInstrument = {
  role: "lamp",
  connected: true,
  model: "kiprim-dc",
  identityLine: "KIPRIM DC310S",
  acceptedByOperator: false,
};
const REFERENCE: RunBenchInstrument = {
  role: "par_ref",
  connected: true,
  model: "minipar-reference",
  identityLine: "hello | Par_REF",
  acceptedByOperator: false,
};
const UNPLUGGED_REFERENCE: RunBenchInstrument = { role: "par_ref", connected: false };
const DECLARED_ID = "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201";
const DECLARED_METER = {
  role: "par_ref",
  connected: true,
  model: `declared:${DECLARED_ID}`,
  identityLine: "ACME,LS-100,SN0007,1.04",
  acceptedByOperator: false,
  declaration: {
    id: DECLARED_ID,
    revision: 2,
    name: "Growth chamber light meter",
    isReference: true,
  },
} satisfies RunBenchInstrument;

function pointsOf(runs: CalibrationDefinitionRun[]) {
  return runs.map((run) => createCalibrationDefinitionRunPoint(run));
}

function compare(
  runs: CalibrationDefinitionRun[],
  { block, points }: { block?: string; points?: CalibrationDefinitionRunPoint[] } = {},
) {
  return new CalibrationRunComparison(runs, points ?? pointsOf(runs), block, t, t, "en-US");
}

function csvRows(comparison: CalibrationRunComparison): string[][] {
  return Papa.parse<string[]>(comparison.csv().replace(/^\uFEFF/, "")).data;
}

describe("CalibrationRunComparison", () => {
  it("names the columns a row shows, with the chosen block's coefficients", () => {
    const comparison = compare([createCalibrationDefinitionRun()]);

    expect(comparison.headers()).toEqual([
      "iot.calibration.runsTab.columns.device",
      "iot.calibration.runsTab.columns.date",
      "iot.calibration.runsTab.columns.version",
      "iot.calibration.runsTab.columns.outcome",
      "iot.calibration.runsTab.columns.operator",
      "iot.calibration.runsTab.columns.reference",
      "slope",
      "intercept",
      "iot.calibration.runsTab.columns.r2",
      "iot.calibration.runsTab.columns.written",
    ]);
  });

  it("shows a run's time in the reader's locale and its numbers rounded", () => {
    const run = createCalibrationDefinitionRun({
      blocks: {
        par: {
          status: "computed",
          coefficients: { slope: 0.123456789, intercept: -1.08 },
          r2: 0.99987654,
        },
      },
    });
    const comparison = compare([run]);

    expect(comparison.dateText(run)).toBe(new Date(run.createdAt).toLocaleString("en-US"));
    expect(comparison.coefficientText(run, "slope")).toBe("0.123457");
    expect(comparison.coefficientText(run, "intercept")).toBe("-1.08");
    expect(comparison.r2Text(run)).toBe("0.9999");
  });

  it("writes a run's values: the time in UTC, numbers as stored, and words for version and write", () => {
    const run = createCalibrationDefinitionRun({
      createdAt: "2026-09-01T12:00:00.000+02:00",
      blocks: {
        par: {
          status: "computed",
          coefficients: { slope: 0.123456789, intercept: -1.08 },
          r2: 0.99987654,
        },
      },
    });

    expect(compare([run]).csvRow(run)).toEqual([
      "MiniPAR 01",
      "2026-09-01T10:00:00.000Z",
      "iot.calibration.runs.definition:1",
      "iot.calibration.status.approved",
      "Ada Bench",
      "iot.calibration.runsTab.referenceByHand",
      "0.123456789",
      "-1.08",
      "0.99987654",
      "iot.calibration.runsTab.verified",
    ]);
  });

  describe("the Reference cell", () => {
    it("lists a reference instrument by model and identity, and leaves the lamp supply out", () => {
      const run = createCalibrationDefinitionRun({ instruments: [LAMP, REFERENCE] });

      expect(compare([run]).referenceText(run)).toBe(
        "iot.calibration.runsTab.referenceInstrument:minipar-reference:hello | Par_REF",
      );
    });

    it("names a declared meter as its lab did, in the table and the CSV", () => {
      const run = createCalibrationDefinitionRun({ instruments: [LAMP, DECLARED_METER] });
      const comparison = compare([run]);
      const named =
        "iot.calibration.runsTab.referenceInstrument:Growth chamber light meter:ACME,LS-100,SN0007,1.04";

      expect(comparison.referenceText(run)).toBe(named);
      expect(csvRows(comparison)[1]).toContain(named);
    });

    it("names the revision of a declared instrument whose name can no longer be read", () => {
      const run = createCalibrationDefinitionRun({
        instruments: [
          {
            ...DECLARED_METER,
            declaration: { ...DECLARED_METER.declaration, name: null, isReference: null },
          },
        ],
      });

      expect(compare([run]).referenceText(run)).toBe(
        "iot.calibration.runsTab.referenceInstrument:iot.calibration.run.instrumentRevision:2:ACME,LS-100,SN0007,1.04",
      );
    });

    it.each([
      ["no instruments recorded", null],
      [
        "only a declared lamp supply",
        [
          {
            ...DECLARED_METER,
            role: "lamp",
            declaration: { ...DECLARED_METER.declaration, isReference: false },
          },
        ],
      ],
      ["only a lamp supply", [LAMP]],
      ["a reference that was not connected", [UNPLUGGED_REFERENCE]],
    ])("reads entered by hand for a run with %s", (_case, instruments) => {
      const run = createCalibrationDefinitionRun({ instruments });

      expect(compare([run]).referenceText(run)).toBe("iot.calibration.runsTab.referenceByHand");
    });
  });

  it("shows a dash for a block without R² or a coefficient, and for a write an unapproved run never had", () => {
    const run = createCalibrationDefinitionRun({
      status: "rejected",
      blocks: { par: { status: "computed", coefficients: { slope: 1.2 }, r2: null } },
      writtenToDeviceAt: null,
    });
    const other = createCalibrationDefinitionRun();
    const comparison = compare([run, other]);

    expect(comparison.coefficientText(run, "intercept")).toBe("–");
    expect(comparison.r2Text(run)).toBe("–");
    expect(comparison.writtenText(run)).toBe("–");
  });

  it("leaves a CSV cell empty where the table shows a dash", () => {
    const run = createCalibrationDefinitionRun({
      status: "rejected",
      blocks: { par: { status: "computed", coefficients: { slope: 1.2 }, r2: null } },
      writtenToDeviceAt: null,
    });
    const other = createCalibrationDefinitionRun();

    expect(compare([run, other]).csvRow(run).slice(-4)).toEqual(["1.2", "", "", ""]);
  });

  it("writes an array coefficient in brackets and a test run by its words", () => {
    const testRun = createCalibrationDefinitionRun({
      definitionVersion: null,
      definitionVersionId: null,
      status: "computed",
      blocks: { gain: { status: "computed", coefficients: { channels: [1, 2.5] }, r2: null } },
    });

    expect(compare([testRun]).csvRow(testRun)).toEqual(
      expect.arrayContaining(["iot.calibration.runs.testRun", "[1, 2.5]"]),
    );
  });

  it("says an approved run that never verified on the device is not verified", () => {
    const run = createCalibrationDefinitionRun({ writtenToDeviceAt: null });

    expect(compare([run]).writtenText(run)).toBe("iot.calibration.runsTab.notVerified");
  });

  describe("blocks and coefficients", () => {
    const twoBlocks = (deviceId: string, deviceName: string, createdAt: string, slope: number) =>
      createCalibrationDefinitionRun({
        deviceId,
        deviceName,
        createdAt,
        blocks: {
          par: { status: "computed", coefficients: { slope, intercept: 0.1 }, r2: 0.99 },
          gain: {
            status: "computed",
            coefficients: { gain: slope * 2, channels: [1, 2] },
            r2: null,
          },
        },
      });
    const runs = [
      twoBlocks("d2", "MiniPAR 02", "2026-10-02T10:00:00.000Z", 1.1),
      twoBlocks("d1", "MiniPAR 01", "2026-10-01T10:00:00.000Z", 1.0),
      twoBlocks("d1", "MiniPAR 01", "2026-09-01T10:00:00.000Z", 0.9),
    ];

    it("lists every block and follows the chosen one, plotting only single values", () => {
      const comparison = compare(runs, { block: "gain" });

      expect(comparison.blocks).toEqual(["gain", "par"]);
      expect(comparison.block).toBe("gain");
      expect(comparison.coefficients).toEqual(["gain", "channels"]);
      expect(comparison.plottableCoefficients).toEqual(["gain"]);
      expect(comparison.coefficientText(runs[0], "channels")).toBe("[1, 2]");
    });

    it("starts on the first block", () => {
      expect(compare(runs).block).toBe("gain");
    });

    it("starts on the first block that holds a coefficient, past one every run skipped", () => {
      const skippedGain = createCalibrationDefinitionRun({
        blocks: {
          par: { status: "computed", coefficients: { slope: 0.96 }, r2: 0.99 },
          gain: { status: "skipped", coefficients: null, r2: null },
        },
      });

      expect(compare([skippedGain]).block).toBe("par");
    });

    // Turning a page must not move the reader to another block or take a column away.
    it("keeps the plotted block and its columns on a page of runs that skipped it", () => {
      const skippedGain = createCalibrationDefinitionRun({
        blocks: {
          par: { status: "computed", coefficients: { slope: 0.96 }, r2: 0.99 },
          gain: { status: "skipped", coefficients: null, r2: null },
        },
      });

      const comparison = compare([skippedGain], { points: pointsOf(runs) });

      expect(comparison.block).toBe("gain");
      expect(comparison.coefficients).toEqual(["gain"]);
      expect(comparison.coefficientText(skippedGain, "gain")).toBe("–");
    });

    it("lists a block only an older run on the page holds", () => {
      const older = createCalibrationDefinitionRun({
        blocks: { dark: { status: "computed", coefficients: { offset: 3.5 }, r2: 0.91 } },
      });

      const comparison = compare([older], { block: "dark", points: pointsOf(runs) });

      expect(comparison.blocks).toEqual(["dark", "gain", "par"]);
      expect(comparison.coefficients).toEqual(["offset"]);
      expect(comparison.plottableCoefficients).toEqual([]);
    });

    it("moves to the first block with a coefficient when no run or point holds the chosen one", () => {
      expect(compare(runs, { block: "dark" }).block).toBe("gain");
    });

    it("falls back to the first block when no block holds a coefficient", () => {
      const allSkipped = createCalibrationDefinitionRun({
        status: "compute_failed",
        blocks: {
          par: { status: "rejected", coefficients: null, r2: 0.4 },
          gain: { status: "skipped", coefficients: null, r2: null },
        },
      });

      expect(compare([allSkipped]).block).toBe("gain");
    });

    it("draws one line per device, oldest point first", () => {
      const series = CalibrationRunComparison.series(pointsOf(runs), "par", "slope");

      expect(series).toEqual([
        {
          deviceId: "d1",
          name: "MiniPAR 01",
          x: [new Date("2026-09-01T10:00:00.000Z"), new Date("2026-10-01T10:00:00.000Z")],
          y: [0.9, 1.0],
        },
        {
          deviceId: "d2",
          name: "MiniPAR 02",
          x: [new Date("2026-10-02T10:00:00.000Z")],
          y: [1.1],
        },
      ]);
    });
  });

  it("writes every run it holds with the columns shown", () => {
    const released = createCalibrationDefinitionRun({ instruments: [REFERENCE] });
    const testRun = createCalibrationDefinitionRun({
      definitionVersion: null,
      definitionVersionId: null,
    });
    const comparison = compare([testRun, released]);

    expect(csvRows(comparison)).toEqual([
      comparison.headers(),
      comparison.csvRow(testRun),
      comparison.csvRow(released),
    ]);
  });

  it("opens the file with a UTF-8 byte order mark so a spreadsheet reads names as UTF-8", () => {
    const comparison = compare([createCalibrationDefinitionRun({ deviceName: "MiniPAR Ø 01" })]);

    expect(comparison.csv().startsWith("\uFEFF")).toBe(true);
    expect(csvRows(comparison)[1][0]).toBe("MiniPAR Ø 01");
  });

  describe("a cell a spreadsheet would run as a formula", () => {
    it.each([
      '=HYPERLINK("https://example.com")',
      '-1+HYPERLINK("https://example.com","x")',
      "-2+3+cmd|' /C calc'!A0",
    ])("escapes the device name %s", (deviceName) => {
      const comparison = compare([createCalibrationDefinitionRun({ deviceName })]);

      const [, row] = csvRows(comparison);

      expect(row[0]).toBe(`'${deviceName}`);
    });

    it("keeps a negative coefficient as it is", () => {
      const comparison = compare([
        createCalibrationDefinitionRun({
          blocks: {
            par: { status: "computed", coefficients: { slope: -1e-7, intercept: -1.08 }, r2: 0.99 },
          },
        }),
      ]);

      const [, row] = csvRows(comparison);

      expect(row).toEqual(expect.arrayContaining(["-1e-7", "-1.08"]));
    });
  });

  it("names the file after the calibration and the day", () => {
    expect(
      CalibrationRunComparison.fileName(
        "MiniPAR PAR calibration, manual bench",
        new Date(2026, 11, 21, 9, 30),
      ),
    ).toBe("minipar-par-calibration-manual-bench-2026-12-21.csv");
  });
});
