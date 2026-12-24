import { describe, expect, it } from "vitest";

import type {
  CalibrationDefinitionSummary,
  CalibrationDefinitionVersion,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { calibrationOffer, needsNoBench } from "./calibration-offer";
import type { VersionAnswer } from "./calibration-offer";

function definition(id: string, name: string): CalibrationDefinitionSummary {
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
  };
}

type Instruments = CalibrationDefinitionVersion["captureProcedure"]["instruments"];

function version(definitionId: string, instruments: Instruments): CalibrationDefinitionVersion {
  return {
    id: `${definitionId}-v1`,
    definitionId,
    version: 1,
    captureProcedure: { instruments, steps: [{ kind: "operator", prompt: "Ready" }] },
    script: "",
    outputSchema: { blocks: {} },
    minFirmwareVersion: null,
    maxFirmwareVersion: null,
    createdBy: "22222222-2222-4222-8222-222222222222",
    createdAt: "2026-12-01T00:00:00.000Z",
  };
}

const MANUAL = definition("manual", "MiniPAR PAR calibration, manual bench");
const AUTOMATED = definition("automated", "MiniPAR PAR calibration, automated bench");
const SPECTRAL = definition("spectral", "MiniPAR spectral PAR calibration, manual bench");

const SENSOR_ONLY: Instruments = [{ role: "dut" }];
const WITH_LAMP: Instruments = [
  { role: "dut" },
  { role: "lamp", handshake: "KIPRIM", model: "kiprim-dc" },
];

describe("needsNoBench", () => {
  it("holds for a procedure whose one instrument is the sensor under test", () => {
    expect(needsNoBench(version("manual", SENSOR_ONLY).captureProcedure)).toBe(true);
  });

  it("does not hold once a bench instrument is declared", () => {
    expect(needsNoBench(version("automated", WITH_LAMP).captureProcedure)).toBe(false);
  });

  it("does not hold for a procedure that writes the device's name onto the sensor", () => {
    expect(
      needsNoBench({
        instruments: SENSOR_ONLY,
        steps: [
          {
            kind: "read",
            series: "unit_name",
            read: [{ instrument: "dut", command: "set_name,{device.name}", as: "name" }],
          },
        ],
      }),
    ).toBe(false);
  });
});

describe("calibrationOffer", () => {
  it("offers only the calibrations that need no bench instrument", () => {
    const answers = new Map<string, VersionAnswer>([
      ["manual", { kind: "fits", version: version("manual", SENSOR_ONLY) }],
      ["automated", { kind: "fits", version: version("automated", WITH_LAMP) }],
    ]);

    const offer = calibrationOffer([MANUAL, AUTOMATED], answers);

    expect(offer.offered.map((choice) => choice.definition.id)).toEqual(["manual"]);
    expect(offer.refused).toEqual([]);
    expect(offer.isSettled).toBe(true);
  });

  it("offers nothing the list route did not answer, so a calibration the operator cannot open never shows", () => {
    const answers = new Map<string, VersionAnswer>([
      ["manual", { kind: "fits", version: version("manual", SENSOR_ONLY) }],
      ["spectral", { kind: "fits", version: version("spectral", SENSOR_ONLY) }],
    ]);

    const offer = calibrationOffer([MANUAL], answers);

    expect(offer.offered.map((choice) => choice.definition.id)).toEqual(["manual"]);
  });

  it("lists a calibration the version route refused with its refusal, before any run starts", () => {
    const refusal = new Error("firmware outside every released range");
    const answers = new Map<string, VersionAnswer>([
      ["manual", { kind: "refused", error: refusal }],
    ]);

    const offer = calibrationOffer([MANUAL], answers);

    expect(offer.offered).toEqual([]);
    expect(offer.refused).toEqual([{ definition: MANUAL, error: refusal }]);
  });

  it("is not settled while a version has still to answer", () => {
    const answers = new Map<string, VersionAnswer>([
      ["manual", { kind: "fits", version: version("manual", SENSOR_ONLY) }],
    ]);

    expect(calibrationOffer([MANUAL, SPECTRAL], answers).isSettled).toBe(false);
  });

  it("is not settled before the list route answers, so it never reads as an empty offer", () => {
    expect(calibrationOffer(undefined, new Map())).toEqual({
      offered: [],
      refused: [],
      benchOnly: [],
      isSettled: false,
    });
  });

  it("offers nothing and keeps the bench-only ones aside when every calibration needs a bench", () => {
    const answers = new Map<string, VersionAnswer>([
      ["automated", { kind: "fits", version: version("automated", WITH_LAMP) }],
    ]);

    const offer = calibrationOffer([AUTOMATED], answers);

    expect(offer).toEqual({ offered: [], refused: [], benchOnly: [AUTOMATED], isSettled: true });
  });
});
