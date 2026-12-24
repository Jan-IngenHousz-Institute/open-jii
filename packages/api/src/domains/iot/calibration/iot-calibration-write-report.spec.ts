import { describe, expect, it } from "vitest";

import { writeReportOf } from "./iot-calibration-write-report.ts";
import {
  BLOCK_REPLIES_MAX_CHARS,
  WRITE_ERROR_MAX_CHARS,
  zReportDeviceCalibrationWriteBody,
} from "./iot-calibration.schema.ts";

const DUMP = "FW: MAC:A0B1C2D3E4F5\nFW: 1.1.3";

function isReportable(report: ReturnType<typeof writeReportOf>) {
  return zReportDeviceCalibrationWriteBody.safeParse({
    calibrationId: "33333333-3333-4333-8333-333333333333",
    writeId: "77777777-7777-4777-8777-777777777777",
    ...report,
  }).success;
}

describe("writeReportOf", () => {
  it("sends each block's verdict apart from its commands and replies", () => {
    const report = writeReportOf({
      par: {
        verified: true,
        exchanges: [
          { command: "set_spec, 1.1893", reply: null },
          { command: "reboot", reply: DUMP },
        ],
      },
      led: { verified: false, error: "Ambit refused set_act", exchanges: [] },
    });

    expect(report).toEqual({
      writeResults: {
        par: { verified: true },
        led: { verified: false, error: "Ambit refused set_act" },
      },
      exchanges: {
        par: [
          { command: "set_spec, 1.1893", reply: null },
          { command: "reboot", reply: DUMP },
        ],
        led: [],
      },
    });
  });

  it("keeps replies whole that fill the block's share exactly", () => {
    const half = "x".repeat(BLOCK_REPLIES_MAX_CHARS / 2);
    const report = writeReportOf({
      par: {
        verified: true,
        exchanges: [
          { command: "cal_par_slope,0.96", reply: half },
          { command: "get_cal_par", reply: half },
        ],
      },
    });

    expect(report.exchanges.par).toEqual([
      { command: "cal_par_slope,0.96", reply: half },
      { command: "get_cal_par", reply: half },
    ]);
  });

  // A unit printing without end must not cost the write its record.
  it("cuts the reply that crosses the share and every one after it, and says so", () => {
    const report = writeReportOf({
      par: {
        verified: false,
        error: "Device readback for par could not be read",
        exchanges: [
          { command: "set_spec, 1.1893", reply: null },
          { command: "reboot", reply: "y".repeat(BLOCK_REPLIES_MAX_CHARS + 10) },
          { command: "hello", reply: "ready" },
        ],
      },
    });

    expect(report.exchanges.par).toEqual([
      { command: "set_spec, 1.1893", reply: null },
      { command: "reboot", reply: "y".repeat(BLOCK_REPLIES_MAX_CHARS), cut: true },
      { command: "hello", reply: "", cut: true },
    ]);
    expect(isReportable(report)).toBe(true);
  });

  it("keeps a refused command's error, and cuts it like a reply once the share runs out", () => {
    const report = writeReportOf({
      par: {
        verified: false,
        error: "Ambit refused set_spec: value out of range",
        exchanges: [
          { command: "reboot", reply: "z".repeat(BLOCK_REPLIES_MAX_CHARS - 5) },
          { command: "set_spec, 1.1893", reply: null, error: "Ambit refused set_spec: value" },
        ],
      },
    });

    expect(report.exchanges.par[1]).toEqual({
      command: "set_spec, 1.1893",
      reply: null,
      error: "Ambit",
      cut: true,
    });
  });

  it("cuts a block's error to what the contract lets it hold", () => {
    const report = writeReportOf({
      par: { verified: false, error: "e".repeat(WRITE_ERROR_MAX_CHARS + 1000), exchanges: [] },
    });

    expect(report.writeResults.par.error).toHaveLength(WRITE_ERROR_MAX_CHARS);
    expect(isReportable(report)).toBe(true);
  });
});
