import { describe, expect, it } from "vitest";

import {
  BLOCK_REPLIES_MAX_CHARS,
  WRITE_ERROR_MAX_CHARS,
  zReportDeviceCalibrationWriteBody,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { writeReportOf } from "./write-report";

const CALIBRATION_ID = "33333333-3333-4333-8333-333333333333";
const WRITE_ID = "77777777-7777-4777-8777-777777777777";

function isReportable(report: ReturnType<typeof writeReportOf>) {
  return zReportDeviceCalibrationWriteBody.safeParse({
    calibrationId: CALIBRATION_ID,
    writeId: WRITE_ID,
    ...report,
  }).success;
}

describe("writeReportOf", () => {
  it("sends each block's verdict apart from its commands and replies", () => {
    const report = writeReportOf({
      par: {
        verified: true,
        exchanges: [
          { command: "set_cal_par,0.96,-1.08", reply: null },
          { command: "get_cal_par", reply: "0.96,-1.08" },
        ],
      },
      spec: { verified: false, error: "MiniPAR refused set_cal_spec", exchanges: [] },
    });

    expect(report).toEqual({
      writeResults: {
        par: { verified: true },
        spec: { verified: false, error: "MiniPAR refused set_cal_spec" },
      },
      exchanges: {
        par: [
          { command: "set_cal_par,0.96,-1.08", reply: null },
          { command: "get_cal_par", reply: "0.96,-1.08" },
        ],
        spec: [],
      },
    });
  });

  // A unit printing without end must not cost the write its record.
  it("cuts the reply that crosses the block's share and every one after it, and says so", () => {
    const report = writeReportOf({
      par: {
        verified: false,
        error: "Device readback for par could not be read",
        exchanges: [
          { command: "get_cal_par", reply: "y".repeat(BLOCK_REPLIES_MAX_CHARS + 10) },
          { command: "hello", reply: "ready" },
        ],
      },
    });

    expect(report.exchanges.par).toEqual([
      { command: "get_cal_par", reply: "y".repeat(BLOCK_REPLIES_MAX_CHARS), cut: true },
      { command: "hello", reply: "", cut: true },
    ]);
    expect(isReportable(report)).toBe(true);
  });

  it("cuts a block's error to what the contract lets it hold", () => {
    const report = writeReportOf({
      par: { verified: false, error: "e".repeat(WRITE_ERROR_MAX_CHARS + 1000), exchanges: [] },
    });

    expect(report.writeResults.par.error).toHaveLength(WRITE_ERROR_MAX_CHARS);
    expect(isReportable(report)).toBe(true);
  });
});
