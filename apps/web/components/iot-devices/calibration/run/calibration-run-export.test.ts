import { createCalibrationRunDetail, createDeviceCalibration } from "@/test/factories";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CalibrationWrite } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CALIBRATION_RUN_EXPORT_FORMAT, CalibrationRunExport } from "./calibration-run-export";

const t = (key: string) => key;

const OPERATOR_ID = "11111111-1111-4111-8111-111111111111";
const REVIEWER_ID = "22222222-2222-4222-8222-222222222222";
const DEVICE_ID = "33333333-3333-4333-8333-333333333333";
const DEFINITION_ID = "44444444-4444-4444-8444-444444444444";

const MINIPAR = { name: "MiniPAR Sensor 01", serialNumber: "MP-0001" };
const AMBIT = { name: "Ambit Logger 01", serialNumber: "AA:BB:CC:DD:EE:01" };

function miniparBenchRun() {
  return createCalibrationRunDetail({
    deviceId: DEVICE_ID,
    definitionId: DEFINITION_ID,
    definitionVersion: 2,
    inputSource: "bench_wizard",
    status: "approved",
    requestedBy: OPERATOR_ID,
    requestedByName: "Bench Operator",
    reviewedBy: REVIEWER_ID,
    reviewedByName: "Lab Lead",
    reviewedAt: "2026-09-01T10:05:00.000Z",
    params: { lamp_output: 1200 },
    instruments: [
      {
        role: "reference",
        connected: true,
        model: "LI-250A",
        identityLine: "LI-250A v2.1",
        acceptedByOperator: false,
        serial: "Q1234",
      },
    ],
    skippedSeries: [],
    blocks: {
      par: {
        status: "computed",
        coefficients: { slope: 0.96, intercept: -1.08 },
        fit: { method: "linear" },
        quality: { passed: true, r2: 0.9998 },
      },
    },
  });
}

function verifiedWrite(overrides: Partial<CalibrationWrite> = {}): CalibrationWrite {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    reportedAt: "2026-09-01T10:06:00.000Z",
    reportedBy: OPERATOR_ID,
    reportedByName: "Bench Operator",
    reportedSerial: "MP-0001",
    results: { par: { verified: true } },
    exchanges: {
      par: [
        { command: "set_par_cal 0.96 -1.08", reply: "OK" },
        { command: "get_par_cal", reply: "0.96 -1.08" },
      ],
    },
    ...overrides,
  };
}

describe("CalibrationRunExport", () => {
  describe("a MiniPAR bench run with one block and a verified write", () => {
    const run = miniparBenchRun();
    const applied = createDeviceCalibration({
      runId: run.id,
      writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
      writes: [verifiedWrite()],
    });
    const runExport = new CalibrationRunExport(
      { run, device: MINIPAR, calibrationName: "PAR calibration, manual bench", applied },
      t,
    );
    const { file } = runExport;

    it("names its format, the run, the device and the calibration version the run carries", () => {
      expect(file.format).toBe(CALIBRATION_RUN_EXPORT_FORMAT);
      expect(file.run).toEqual({
        id: run.id,
        testRun: false,
        status: "approved",
        source: "bench_wizard",
        startedAt: run.createdAt,
        finishedAt: run.finishedAt,
        firmwareVersion: "1.03",
        error: null,
      });
      expect(file.device).toEqual({ id: DEVICE_ID, ...MINIPAR });
      expect(file.calibration).toEqual({
        id: DEFINITION_ID,
        name: "PAR calibration, manual bench",
        version: 2,
      });
    });

    it("names who ran it and who approved it, and when", () => {
      expect(file.ranBy).toEqual({ id: OPERATOR_ID, name: "Bench Operator" });
      expect(file.review).toEqual({
        outcome: "approved",
        at: "2026-09-01T10:05:00.000Z",
        by: { id: REVIEWER_ID, name: "Lab Lead" },
      });
    });

    it("carries the settings, the instruments, the readings and the fit", () => {
      expect(file.settings).toEqual({ lamp_output: 1200 });
      expect(file.instruments).toEqual(run.instruments);
      expect(file.readings).toEqual(run.payload);
      expect(file.blocks).toEqual({
        computed: {
          par: {
            status: "computed",
            coefficients: { slope: 0.96, intercept: -1.08 },
            fit: { method: "linear" },
            quality: { passed: true, r2: 0.9998 },
          },
        },
        rejected: {},
        skipped: {},
      });
    });

    it("calls the write verified and keeps each command with what the unit answered", () => {
      expect(file.write).toEqual({
        status: "verified",
        verifiedAt: "2026-09-01T10:06:00.000Z",
        replacedBlocks: {},
        verification: null,
      });
      expect(file.writes).toEqual([
        {
          id: "55555555-5555-4555-8555-555555555555",
          reportedAt: "2026-09-01T10:06:00.000Z",
          reportedBy: { id: OPERATOR_ID, name: "Bench Operator" },
          reportedSerial: "MP-0001",
          blocks: {
            par: {
              verified: true,
              error: null,
              exchanges: [
                { command: "set_par_cal 0.96 -1.08", reply: "OK" },
                { command: "get_par_cal", reply: "0.96 -1.08" },
              ],
            },
          },
        },
      ]);
    });

    it("lists only the facts nobody recorded, and keeps the empty list the bench did record", () => {
      expect(file.skippedSeries).toEqual([]);
      expect(file.notRecorded).toEqual([
        "run.error",
        "deviceState.before",
        "deviceState.after",
        "write.verification",
        "writes[0].blocks.par.error",
      ]);
      expect(file.withheld).toEqual([]);
    });

    it("names the file after the device, the calibration and the day the run started", () => {
      expect(runExport.fileName()).toBe(
        "minipar-sensor-01-par-calibration-manual-bench-2026-09-01.json",
      );
      expect(JSON.parse(runExport.json())).toEqual(file);
    });
  });

  describe("an Ambit run with several blocks and two write reports", () => {
    const before = {
      family: "ambit",
      mac: "AA:BB:CC:DD:EE:01",
      coefficients: { par_gain: 1, led_gain: 1 },
      isComplete: true,
    };
    const after = { ...before, coefficients: { par_gain: 1.02, led_gain: 1 } };
    const run = createCalibrationRunDetail({
      status: "approved",
      reviewedBy: REVIEWER_ID,
      reviewedByName: "Lab Lead",
      reviewedAt: "2026-09-01T10:05:00.000Z",
      blocks: {
        par_gain: { status: "computed", coefficients: { par_gain: 1.02 }, fit: { r2: 0.999 } },
        led_gain: {
          status: "rejected",
          reason: "R² 0.91 is below 0.99",
          quality: { passed: false, r2: 0.91 },
        },
        dark_baseline: { status: "skipped", reason: "No dark cover on the bench" },
      },
      preInfo: before,
      postInfo: after,
    });
    const failed: CalibrationWrite = {
      id: "66666666-6666-4666-8666-666666666666",
      reportedAt: "2026-09-01T10:06:00.000Z",
      reportedBy: null,
      reportedByName: null,
      reportedSerial: null,
      results: { par_gain: { verified: false, error: "The unit refused set_par_gain" } },
      exchanges: null,
    };
    const verified = verifiedWrite({
      id: "77777777-7777-4777-8777-777777777777",
      reportedAt: "2026-09-01T10:09:00.000Z",
      reportedSerial: "AA:BB:CC:DD:EE:01",
      results: { par_gain: { verified: true } },
      exchanges: {
        par_gain: [
          { command: "set_par_gain 1.02", reply: "OK" },
          { command: "print_info", reply: "Ambit v1.1.4 ...", cut: true },
        ],
      },
    });
    const check = { par_check: [{ stimulus: 0.8, par_raw: 204.1, par_ref: 200 }] };
    const applied = createDeviceCalibration({
      runId: run.id,
      blocks: { par_gain: { coefficients: { par_gain: 1.02 } } },
      writtenToDeviceAt: "2026-09-01T10:09:00.000Z",
      writes: [failed, verified],
      verification: check,
    });
    const { file } = new CalibrationRunExport(
      { run, device: AMBIT, calibrationName: "Ambit gains", applied },
      t,
    );

    it("keeps rejected and skipped blocks apart from the one that computed", () => {
      expect(file.blocks).toEqual({
        computed: {
          par_gain: {
            status: "computed",
            coefficients: { par_gain: 1.02 },
            fit: { r2: 0.999 },
            quality: null,
          },
        },
        rejected: {
          led_gain: {
            status: "rejected",
            reason: "R² 0.91 is below 0.99",
            fit: null,
            quality: { passed: false, r2: 0.91 },
          },
        },
        skipped: {
          dark_baseline: { status: "skipped", reason: "No dark cover on the bench" },
        },
      });
    });

    it("holds the unit's state before the session and after the write", () => {
      expect(file.deviceState).toEqual({ before, after });
    });

    it("carries both write reports oldest first, the failed one with its commands not recorded", () => {
      expect(file.writes.map((write) => write.id)).toEqual([failed.id, verified.id]);
      expect(file.writes[0]).toEqual({
        id: failed.id,
        reportedAt: "2026-09-01T10:06:00.000Z",
        reportedBy: null,
        reportedSerial: null,
        blocks: {
          par_gain: { verified: false, error: "The unit refused set_par_gain", exchanges: null },
        },
      });
      expect(file.writes[1]?.blocks.par_gain?.exchanges).toEqual([
        { command: "set_par_gain 1.02", reply: "OK" },
        { command: "print_info", reply: "Ambit v1.1.4 ...", cut: true },
      ]);
    });

    it("keeps what the check read with the new coefficients", () => {
      expect(file.write).toEqual({
        status: "verified",
        verifiedAt: "2026-09-01T10:09:00.000Z",
        replacedBlocks: {},
        verification: check,
      });
    });

    it("names what the platform did not record", () => {
      expect(file.notRecorded).toEqual([
        "run.error",
        "settings",
        "instruments",
        "skippedSeries",
        "blocks.computed.par_gain.quality",
        "blocks.rejected.led_gain.fit",
        "writes[0].reportedBy",
        "writes[0].reportedSerial",
        "writes[0].blocks.par_gain.exchanges",
        "writes[1].blocks.par_gain.error",
      ]);
    });
  });

  describe("an external-bench MiniPAR run with nothing recorded beyond the intake", () => {
    const run = createCalibrationRunDetail({
      inputSource: "external_bench",
      status: "computed",
      requestedByName: null,
      blocks: { par: { status: "computed", coefficients: { slope: 1.01, intercept: 0 } } },
      payload: null,
      params: null,
      instruments: null,
      skippedSeries: null,
      preInfo: null,
      postInfo: null,
      firmwareVersion: null,
    });
    const { file } = new CalibrationRunExport(
      { run, device: MINIPAR, calibrationName: "PAR calibration", applied: undefined },
      t,
    );

    it("writes each missing fact as null and lists its path", () => {
      expect(file.review).toBeNull();
      expect(file.readings).toBeNull();
      expect(file.write).toBeNull();
      expect(file.notRecorded).toEqual([
        "run.firmwareVersion",
        "run.error",
        "review",
        "settings",
        "instruments",
        "readings",
        "skippedSeries",
        "blocks.computed.par.fit",
        "blocks.computed.par.quality",
        "deviceState.before",
        "deviceState.after",
        "write",
      ]);
    });

    it("lists no write report for a run nobody approved", () => {
      expect(file.writes).toEqual([]);
    });

    it("names a person without a name as the page does, never by id", () => {
      expect(file.ranBy.name).toBe("common.unnamedAccount");
    });
  });

  it("says a write that sent no command sent none, and a partial write did not complete", () => {
    const run = miniparBenchRun();
    const applied = createDeviceCalibration({
      runId: run.id,
      writtenToDeviceAt: null,
      writes: [verifiedWrite({ results: { par: { verified: false } }, exchanges: { par: [] } })],
    });

    const { file } = new CalibrationRunExport(
      { run, device: MINIPAR, calibrationName: "PAR calibration", applied },
      t,
    );

    expect(file.writes[0]?.blocks.par?.exchanges).toEqual([]);
    expect(file.notRecorded).not.toContain("writes[0].blocks.par.exchanges");
    expect(file.write).toEqual({
      status: "not completed",
      verifiedAt: null,
      replacedBlocks: {},
      verification: null,
    });
  });

  it("says an approved calibration was never written when no write was reported", () => {
    const run = miniparBenchRun();
    const applied = createDeviceCalibration({ runId: run.id });

    const { file } = new CalibrationRunExport(
      { run, device: MINIPAR, calibrationName: "PAR calibration", applied },
      t,
    );

    expect(file.write).toEqual({
      status: "never written",
      verifiedAt: null,
      replacedBlocks: {},
      verification: null,
    });
    expect(file.writes).toEqual([]);
  });

  it("says a test run was one, rather than listing its version as not recorded", () => {
    const run = createCalibrationRunDetail({
      definitionVersion: null,
      definitionVersionId: null,
      status: "computed",
    });

    const { file } = new CalibrationRunExport(
      { run, device: MINIPAR, calibrationName: "PAR calibration", applied: undefined },
      t,
    );

    expect(file.run.testRun).toBe(true);
    expect(file.calibration.version).toBeNull();
    expect(file.notRecorded).not.toContain("calibration.version");
  });

  it("names the declared instrument a run measured with", () => {
    const declaration = {
      id: "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
      revision: 2,
      name: "Growth chamber light meter",
      isReference: true,
    };
    const run = createCalibrationRunDetail({
      instruments: [
        {
          role: "par_ref",
          connected: true,
          model: `declared:${declaration.id}`,
          identityLine: "ACME,LS-100,SN0007,1.04",
          acceptedByOperator: false,
          declaration,
        },
      ],
    });

    const { file } = new CalibrationRunExport(
      { run, device: MINIPAR, calibrationName: "PAR calibration", applied: undefined },
      t,
    );

    expect(file.instruments).toMatchObject([{ role: "par_ref", declaration }]);
  });

  it("dates the blocks a later approval replaced", () => {
    const run = miniparBenchRun();
    const applied = createDeviceCalibration({
      runId: run.id,
      blocks: { par: { coefficients: { slope: 0.96 } }, led: { coefficients: { gain: 0.8 } } },
      blockSupersededAt: { par: null, led: "2026-09-02T08:00:00.000Z" },
    });

    const { file } = new CalibrationRunExport(
      { run, device: MINIPAR, calibrationName: "PAR calibration", applied },
      t,
    );

    expect(file.write?.replacedBlocks).toEqual({ led: "2026-09-02T08:00:00.000Z" });
  });

  it("calls a rejected run rejected, with who rejected it", () => {
    const run = createCalibrationRunDetail({
      status: "rejected",
      reviewedBy: REVIEWER_ID,
      reviewedByName: "Lab Lead",
      reviewedAt: "2026-09-01T10:05:00.000Z",
    });

    const { file } = new CalibrationRunExport(
      { run, device: MINIPAR, calibrationName: "PAR calibration", applied: undefined },
      t,
    );

    expect(file.review).toEqual({
      outcome: "rejected",
      at: "2026-09-01T10:05:00.000Z",
      by: { id: REVIEWER_ID, name: "Lab Lead" },
    });
  });

  // The platform holds the name, so it is withheld from this reader, not missing.
  it("withholds the name of a calibration the reader may not read", () => {
    const runExport = new CalibrationRunExport(
      { run: miniparBenchRun(), device: MINIPAR, calibrationName: null, applied: undefined },
      t,
    );

    expect(runExport.file.calibration.name).toBeNull();
    expect(runExport.file.withheld).toEqual(["calibration.name"]);
    expect(runExport.file.notRecorded).not.toContain("calibration.name");
    expect(runExport.fileName()).toBe(`minipar-sensor-01-${DEFINITION_ID}-2026-09-01.json`);
  });

  describe("in a time zone east of UTC", () => {
    beforeEach(() => {
      vi.stubEnv("TZ", "Europe/Amsterdam");
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("dates the file by the day the record shows the run started", () => {
      const run = createCalibrationRunDetail({ createdAt: "2026-09-01T22:30:00.000Z" });

      const runExport = new CalibrationRunExport(
        { run, device: MINIPAR, calibrationName: "PAR calibration", applied: undefined },
        t,
      );

      expect(new Date(run.createdAt).getDate()).toBe(2);
      expect(runExport.fileName()).toBe("minipar-sensor-01-par-calibration-2026-09-02.json");
    });
  });

  it("names the file after an unnamed device's serial and lists the name as missing", () => {
    const runExport = new CalibrationRunExport(
      {
        run: miniparBenchRun(),
        device: { name: null, serialNumber: "MP-0001" },
        calibrationName: "PAR calibration",
        applied: undefined,
      },
      t,
    );

    expect(runExport.file.device.name).toBeNull();
    expect(runExport.file.notRecorded).toContain("device.name");
    expect(runExport.fileName()).toBe("mp-0001-par-calibration-2026-09-01.json");
  });
});
