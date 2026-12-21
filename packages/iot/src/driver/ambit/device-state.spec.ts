import { describe, expect, it } from "vitest";

import { parseAmbitBootDump } from "./device-info.ts";
import type { AmbitDeviceInfo } from "./device-info.ts";
import { ambitDeviceState } from "./device-state.ts";
import type { AmbitSpectralCalibrationRead } from "./device-state.ts";

const DUMP = [
  "Calibration: ADPD: 1021\t987\t1103\t954\t1200\t1015",
  "Calibration: Act_50:983\tAct_100:2032\tAct_150:3121\tAct_200:4174\tAct_250:5233",
  "Calibration: Name:Ambit 01\tActinic:0.241200\tSpec:1.189300\tEmit:0.991000" +
    "\tSun:1.000000\tTemp_offset:-0.350000\tTemp_slope:1.002000",
  "MLX: 100\t101\t102\t103\t104\t105\t106\t107\t108\t109\t110\t111\t112\t113\t",
  "FW: MAC:f5e4d3c2b1a0\tSize:1245184\tDate:Mar  5 2026",
  "FW: 1.1.3",
].join("\n");

const SPECTRAL: AmbitSpectralCalibrationRead = {
  reported: true,
  values: {
    spec_offset: [0, 0],
    spec_sens: [1, 1],
    par_weight: [0.5, 0.5],
    par_slope: 1,
    par_intercept: 0,
  },
};

function parsed(dump: string): AmbitDeviceInfo {
  const info = parseAmbitBootDump(dump);
  if (!info) {
    throw new Error("expected the dump to be recognised");
  }
  return info;
}

describe("ambitDeviceState", () => {
  it("records every field the dump printed, the MAC as printed", () => {
    const state = ambitDeviceState(parsed(DUMP), SPECTRAL);

    expect(state).toMatchObject({
      family: "ambit",
      mac: "f5e4d3c2b1a0",
      firmwareVersion: "1.1.3",
      firmwareDate: "Mar  5 2026",
      name: "Ambit 01",
      baseline: [1021, 987, 1103, 954, 1200, 1015],
      actinicCurve: { "50": 983, "100": 2032, "150": 3121, "200": 4174, "250": 5233 },
      spectralCalibration: SPECTRAL,
      isComplete: true,
    });
    expect(Object.keys(state.coefficients)).toHaveLength(6);
    expect(state.mlxCoefficients).toHaveLength(14);
  });

  it("is complete without a spectral calibration the firmware cannot report", () => {
    const state = ambitDeviceState(parsed(DUMP), { reported: false });

    expect(state.spectralCalibration).toEqual({ reported: false });
    expect(state.isComplete).toBe(true);
  });

  it("keeps the fields of a dump that stopped early and marks it incomplete", () => {
    const cut = DUMP.split("\n").slice(0, 3).join("\n");
    const state = ambitDeviceState(parsed(cut), SPECTRAL);

    expect(state.name).toBe("Ambit 01");
    expect(state.baseline).toHaveLength(6);
    expect(state.mac).toBeUndefined();
    expect(state.firmwareVersion).toBeUndefined();
    expect(state.isComplete).toBe(false);
  });

  it("is incomplete when the spectral calibration could not be read", () => {
    const state = ambitDeviceState(parsed(DUMP), undefined);

    expect(state).not.toHaveProperty("spectralCalibration");
    expect(state.isComplete).toBe(false);
  });
});
