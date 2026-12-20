import { describe, expect, it } from "vitest";

import {
  BLOCK_REPLIES_MAX_CHARS,
  WRITE_ERROR_MAX_CHARS,
  zReportDeviceCalibrationWriteBody,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { ITransportAdapter } from "@repo/iot";
import { AmbitDriver, writeCalibrationBlocks } from "@repo/iot";

import { writeReportOf } from "./write-report";

const DUMP = "FW: MAC:A0B1C2D3E4F5\nFW: 1.1.3";
const CALIBRATION_ID = "33333333-3333-4333-8333-333333333333";
const WRITE_ID = "77777777-7777-4777-8777-777777777777";

/** An Ambit console that takes the gain and then reboots into nothing but its ROM log. */
function ambitPrintingRomLogOnly(romLog: string): ITransportAdapter {
  let deliver: ((data: string) => void) | undefined;
  const reply = (line: string) => {
    if (line === "hello") return "NEW AmbitV004 Ready\n";
    if (line === "reboot") return `${romLog}\n`;
    return "";
  };

  return {
    isConnected: () => true,
    send: (payload) => {
      const [command = ""] = payload.trim().split(",");
      const answer = reply(command);
      setTimeout(() => deliver?.(answer), 0);
      return Promise.resolve();
    },
    onDataReceived: (callback) => {
      deliver = callback;
    },
    onStatusChanged: () => undefined,
    disconnect: () => Promise.resolve(),
  };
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
    const body = zReportDeviceCalibrationWriteBody.safeParse({
      calibrationId: CALIBRATION_ID,
      writeId: WRITE_ID,
      ...report,
    });
    expect(body.success).toBe(true);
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
    const body = zReportDeviceCalibrationWriteBody.safeParse({
      calibrationId: CALIBRATION_ID,
      writeId: WRITE_ID,
      ...report,
    });
    expect(body.success).toBe(true);
  });

  // The read-back error used to quote the whole reply, so a dump the parser could not read
  // made the contract refuse the report and the write went unrecorded.
  it("records a write whose read-back is a dump longer than an error may hold", async () => {
    const romLog = Array.from({ length: 120 }, (_, line) => `load:0x3fff${line},len:1344`).join(
      "\n",
    );
    expect(romLog.length).toBeGreaterThan(WRITE_ERROR_MAX_CHARS);
    const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
    await driver.initialize(ambitPrintingRomLogOnly(romLog));

    const results = await writeCalibrationBlocks(driver, "ambit", {
      par: { coefficients: { spec: 1.1893 } },
    });
    const report = writeReportOf(results);

    expect(report.writeResults.par).toEqual({
      verified: false,
      error: 'Device readback for "par" could not be read',
    });
    expect(report.exchanges.par.at(-1)).toEqual({ command: "reboot", reply: romLog });
    const body = zReportDeviceCalibrationWriteBody.safeParse({
      calibrationId: CALIBRATION_ID,
      writeId: WRITE_ID,
      ...report,
    });
    expect(body.success).toBe(true);
  }, 20_000);
});
