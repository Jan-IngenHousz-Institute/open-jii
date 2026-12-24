import { describe, expect, it } from "vitest";

import type {
  CalibrationDefinitionSummary,
  CalibrationFit,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import {
  calibrationOffer,
  needsNoBench,
  offerQuery,
  reportedFirmware,
  versionQuery,
} from "./calibration-offer";

type FittingVersion = Extract<CalibrationFit, { fits: true }>;

const SENSOR_ONLY: FittingVersion = {
  fits: true,
  version: 1,
  instruments: [{ role: "dut" }],
  writesDeviceName: false,
};
const WITH_LAMP: FittingVersion = {
  ...SENSOR_ONLY,
  instruments: [{ role: "dut" }, { role: "lamp", handshake: "KIPRIM", model: "kiprim-dc" }],
};

function definition(id: string, name: string, fit: CalibrationFit): CalibrationDefinitionSummary {
  return {
    id,
    family: "minipar",
    name,
    description: null,
    version: 2,
    organizationId: null,
    visibility: "public",
    createdBy: "22222222-2222-4222-8222-222222222222",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    isDraft: false,
    releasedAt: "2026-12-01T00:00:00.000Z",
    releasedBy: "22222222-2222-4222-8222-222222222222",
    latestReleasedVersion: 1,
    fit,
  };
}

const MANUAL = definition("manual", "MiniPAR PAR calibration, manual bench", SENSOR_ONLY);
const AUTOMATED = definition("automated", "MiniPAR PAR calibration, automated bench", WITH_LAMP);

describe("reportedFirmware", () => {
  it("keeps what the sensor reported, and leaves out what the contract would refuse", () => {
    const identity = { family: "minipar", raw: {} } as const;

    expect(reportedFirmware({ ...identity, firmwareVersion: " 1.4.0-rc1 " })).toBe("1.4.0-rc1");
    expect(reportedFirmware({ ...identity, firmwareVersion: "unknown" })).toBeUndefined();
    expect(reportedFirmware(identity)).toBeUndefined();
    expect(reportedFirmware(undefined)).toBeUndefined();
  });
});

describe("what the server is asked", () => {
  it("names the firmware to the list and to the version route alike", () => {
    expect(offerQuery("minipar", "1.4.0")).toEqual({
      family: "minipar",
      released: "true",
      firmware: "1.4.0",
    });
    expect(versionQuery("manual", "1.4.0")).toEqual({ definitionId: "manual", firmware: "1.4.0" });
  });

  it("says that the sensor named no firmware, so the version is one its run is accepted with", () => {
    expect(offerQuery("minipar", undefined)).toEqual({
      family: "minipar",
      released: "true",
      firmwareUnreported: "true",
    });
    expect(versionQuery("manual", undefined)).toEqual({
      definitionId: "manual",
      firmwareUnreported: "true",
    });
  });
});

describe("needsNoBench", () => {
  it("holds for a version whose one instrument is the sensor under test", () => {
    expect(needsNoBench(SENSOR_ONLY)).toBe(true);
  });

  it("does not hold once a bench instrument is declared", () => {
    expect(needsNoBench(WITH_LAMP)).toBe(false);
  });

  it("does not hold for a version that writes the device's name onto the sensor", () => {
    expect(needsNoBench({ ...SENSOR_ONLY, writesDeviceName: true })).toBe(false);
  });
});

describe("calibrationOffer", () => {
  it("offers only the calibrations that need no bench instrument, at the version that fits", () => {
    const offer = calibrationOffer([MANUAL, AUTOMATED]);

    expect(offer).toEqual({
      offered: [{ definition: MANUAL, version: 1 }],
      refused: [],
      benchOnly: [AUTOMATED],
      isSettled: true,
    });
  });

  it("lists a calibration none of whose versions fit with the reason, before any run starts", () => {
    const reason = {
      code: "FIRMWARE_OUT_OF_RANGE",
      details: { firmwareVersion: "1.4.0", ranges: [] },
    };
    const later = definition("later", "MiniPAR PAR calibration, firmware 2", {
      fits: false,
      reason,
    });

    expect(calibrationOffer([later])).toEqual({
      offered: [],
      refused: [{ definition: later, reason }],
      benchOnly: [],
      isSettled: true,
    });
  });

  it("is not settled before the list route answers, so it never reads as an empty offer", () => {
    expect(calibrationOffer(undefined)).toEqual({
      offered: [],
      refused: [],
      benchOnly: [],
      isSettled: false,
    });
  });

  it("has nothing to offer once the list route answered with no calibration", () => {
    expect(calibrationOffer([])).toEqual({
      offered: [],
      refused: [],
      benchOnly: [],
      isSettled: true,
    });
  });
});
