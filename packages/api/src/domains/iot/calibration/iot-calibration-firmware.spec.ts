import { describe, expect, it } from "vitest";

import {
  compareFirmwareVersions,
  firmwareCeilingIssue,
  firmwareFloorIssue,
  firmwareRangeHolds,
  firmwareRangeIssue,
  outdatedCalibrationBlocks,
  zCreateCalibrationDefinitionBody,
  zUpdateCalibrationDefinitionBody,
} from "./iot-calibration.schema.ts";
import type {
  ActiveCalibrationBlock,
  ActiveDeviceCalibration,
  ProvenFirmwareRange,
} from "./iot-calibration.schema.ts";

describe("compareFirmwareVersions", () => {
  it("orders by major, minor, then patch", () => {
    expect(compareFirmwareVersions("1.1.3", "1.1.4")).toBeLessThan(0);
    expect(compareFirmwareVersions("1.2.0", "1.1.9")).toBeGreaterThan(0);
    expect(compareFirmwareVersions("2.0.0", "1.9.9")).toBeGreaterThan(0);
  });

  it("treats equal versions as equivalent", () => {
    expect(compareFirmwareVersions("1.1.3", "1.1.3")).toBe(0);
  });

  it("compares numerically, not as strings", () => {
    // The bug a lexicographic compare would have: "1.1.10" < "1.1.9".
    expect(compareFirmwareVersions("1.1.10", "1.1.9")).toBeGreaterThan(0);
  });

  // A release's prerelease suffix is not device-visible: the firmware reports
  // only the numeric core, so 1.1.3-rc1 satisfies a 1.1.3 requirement.
  it("ignores a prerelease suffix", () => {
    expect(compareFirmwareVersions("1.1.3-rc1", "1.1.3")).toBe(0);
  });

  it("returns null when a version cannot be parsed", () => {
    expect(compareFirmwareVersions("unknown", "1.1.3")).toBeNull();
    expect(compareFirmwareVersions("1.1.3", "")).toBeNull();
    expect(compareFirmwareVersions("1", "1.1.3")).toBeNull();
  });

  // MiniPAR reports two parts ("1.03"); a definition may still set a
  // three-part minimum, and the two must compare against each other.
  it("treats a missing patch as zero", () => {
    expect(compareFirmwareVersions("1.03", "1.03.0")).toBe(0);
    expect(compareFirmwareVersions("1.03", "1.03.1")).toBeLessThan(0);
    expect(compareFirmwareVersions("1.04", "1.03")).toBeGreaterThan(0);
    expect(compareFirmwareVersions("1.1", "1.03")).toBeLessThan(0);
  });
});

describe("firmwareFloorIssue", () => {
  it("raises nothing when the definition sets no floor", () => {
    expect(firmwareFloorIssue(null, undefined)).toBeNull();
    expect(firmwareFloorIssue(null, "0.9.0")).toBeNull();
  });

  // Fail closed: older firmware answers unknown commands with numbers that look like data.
  it("refuses a device that reported no version once a floor is set", () => {
    expect(firmwareFloorIssue("1.1.3", undefined)).toBe(
      "This calibration requires firmware 1.1.3; the device did not report a version",
    );
  });

  it("refuses firmware below the floor and names both versions", () => {
    expect(firmwareFloorIssue("1.1.3", "1.1.2")).toBe(
      "This calibration requires firmware 1.1.3; the device reports 1.1.2",
    );
  });

  it("accepts the floor itself and anything newer", () => {
    expect(firmwareFloorIssue("1.1.3", "1.1.3")).toBeNull();
    expect(firmwareFloorIssue("1.1.3", "1.2.0")).toBeNull();
    expect(firmwareFloorIssue("1.1.3", "1.1.3-rc1")).toBeNull();
  });

  it("says when the two versions cannot be compared", () => {
    expect(firmwareFloorIssue("1.1.3", "2026-02-11")).toBe(
      "Could not compare the device firmware 2026-02-11 against the required 1.1.3",
    );
  });
});

describe("firmwareCeilingIssue", () => {
  it("raises nothing when the version is open-ended", () => {
    expect(firmwareCeilingIssue(null, undefined)).toBeNull();
    expect(firmwareCeilingIssue(null, "9.9.9")).toBeNull();
  });

  it("refuses a device that reported no version once a newest is set", () => {
    expect(firmwareCeilingIssue("1.05", undefined)).toBe(
      "This calibration applies up to firmware 1.05; the device did not report a version",
    );
  });

  it("refuses firmware past the newest and names both versions", () => {
    expect(firmwareCeilingIssue("1.05", "1.06")).toBe(
      "This calibration applies up to firmware 1.05; the device reports 1.06",
    );
  });

  // The newest compares as the floor does: a missing patch is zero, a suffix is not compared.
  it("accepts the newest itself and anything older", () => {
    expect(firmwareCeilingIssue("1.05", "1.05")).toBeNull();
    expect(firmwareCeilingIssue("1.05", "1.05-rc1")).toBeNull();
    expect(firmwareCeilingIssue("1.05", "1.04")).toBeNull();
    expect(firmwareCeilingIssue("1.05", "1.05.1")).not.toBeNull();
  });

  it("says when the two versions cannot be compared", () => {
    expect(firmwareCeilingIssue("1.05", "2026-02-11")).toBe(
      "Could not compare the device firmware 2026-02-11 against the newest 1.05",
    );
  });
});

describe("firmwareRangeIssue", () => {
  const range = { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" };

  it("holds both edges of a range", () => {
    expect(firmwareRangeIssue(range, "1.03")).toBeNull();
    expect(firmwareRangeIssue(range, "1.05")).toBeNull();
  });

  it("refuses firmware just outside either edge", () => {
    expect(firmwareRangeIssue(range, "1.02")).toBe(
      "This calibration requires firmware 1.03; the device reports 1.02",
    );
    expect(firmwareRangeIssue(range, "1.06")).toBe(
      "This calibration applies up to firmware 1.05; the device reports 1.06",
    );
  });

  it("holds any newer firmware when the version has no newest", () => {
    expect(firmwareRangeIssue({ ...range, maxFirmwareVersion: null }, "7.0")).toBeNull();
  });

  it("holds any firmware, reported or not, when neither end is set", () => {
    const open = { minFirmwareVersion: null, maxFirmwareVersion: null };
    expect(firmwareRangeIssue(open, undefined)).toBeNull();
    expect(firmwareRangeIssue(open, "0.1")).toBeNull();
  });
});

describe("firmwareRangeHolds", () => {
  const range = { minFirmwareVersion: "1.03", maxFirmwareVersion: "1.05" };

  it("answers for a firmware it can compare", () => {
    expect(firmwareRangeHolds(range, "1.04")).toBe(true);
    expect(firmwareRangeHolds(range, "1.06")).toBe(false);
  });

  it("knows nothing without a range, without a firmware, or for a build with no number", () => {
    expect(firmwareRangeHolds(null, "1.04")).toBeNull();
    expect(firmwareRangeHolds(range, null)).toBeNull();
    expect(firmwareRangeHolds(range, "g2a76435-dirty")).toBeNull();
  });
});

describe("outdatedCalibrationBlocks", () => {
  const IN_FORCE = "33333333-3333-4333-8333-333333333333";
  const EARLIER = "44444444-4444-4444-8444-444444444444";
  const RUN = "55555555-5555-4555-8555-555555555555";
  const BEFORE_THE_RUN = "2026-08-31T10:00:00.000Z";
  const RAN_AT = "2026-09-01T10:00:00.000Z";
  const AFTER_THE_RUN = "2026-09-02T10:00:00.000Z";
  const TO_1_05: ProvenFirmwareRange = {
    minFirmwareVersion: "1.03",
    maxFirmwareVersion: "1.05",
    provenAt: RAN_AT,
  };
  const FROM_1_06: ProvenFirmwareRange = {
    minFirmwareVersion: "1.06",
    maxFirmwareVersion: null,
    provenAt: RAN_AT,
  };

  function inForce(overrides: Partial<ActiveCalibrationBlock>): ActiveCalibrationBlock {
    return {
      coefficients: { slope: 0.96 },
      calibrationId: IN_FORCE,
      runId: RUN,
      validFrom: "2026-09-01T10:05:00.000Z",
      writtenToDeviceAt: null,
      writeResult: null,
      firmwareRange: TO_1_05,
      onDevice: null,
      ...overrides,
    };
  }

  function deviceWith(blocks: ActiveDeviceCalibration["blocks"]): ActiveDeviceCalibration {
    return { deviceId: "11111111-1111-4111-8111-111111111111", blocks, benchFirmware: null };
  }

  const written = (firmwareRange: ProvenFirmwareRange | null) =>
    inForce({ firmwareRange, onDevice: { calibrationId: IN_FORCE, firmwareRange } });

  const waitingToBeWritten = (
    firmwareRange: ProvenFirmwareRange | null,
    lastVerified: ProvenFirmwareRange | null = TO_1_05,
  ) =>
    inForce({ firmwareRange, onDevice: { calibrationId: EARLIER, firmwareRange: lastVerified } });

  it.each(["1.03", "1.04", "1.05", "1.05-rc1"])("marks nothing on %s, inside the range", (fw) => {
    expect(outdatedCalibrationBlocks(deviceWith({ par: written(TO_1_05) }), fw)).toEqual([]);
  });

  it.each(["1.02", "1.05.1", "1.06"])("marks a written calibration on %s, outside it", (fw) => {
    expect(outdatedCalibrationBlocks(deviceWith({ par: written(TO_1_05) }), fw)).toEqual([
      { name: "par", runId: RUN, madeFor: TO_1_05, isLastVerified: false, isWriteEnough: false },
    ]);
  });

  it("marks nothing above a version with no newest firmware", () => {
    const calibration = deviceWith({ par: written(FROM_1_06) });

    expect(outdatedCalibrationBlocks(calibration, "9.0")).toEqual([]);
    expect(outdatedCalibrationBlocks(calibration, "1.05")).toHaveLength(1);
  });

  it("judges an approval the unit never took by its own range", () => {
    const calibration = deviceWith({ par: inForce({ firmwareRange: TO_1_05 }) });

    expect(outdatedCalibrationBlocks(calibration, "1.05")).toEqual([]);
    expect(outdatedCalibrationBlocks(calibration, "1.06")).toMatchObject([
      { name: "par", isLastVerified: false, isWriteEnough: false },
    ]);
  });

  it("stays marked while a calibration for this firmware is approved but not written", () => {
    const calibration = deviceWith({ par: waitingToBeWritten(FROM_1_06) });

    expect(outdatedCalibrationBlocks(calibration, "1.06")).toEqual([
      { name: "par", runId: RUN, madeFor: TO_1_05, isLastVerified: true, isWriteEnough: true },
    ]);
  });

  // Writing it would be refused, so the mark is about the approval and not about the unit.
  it.each([
    ["fits", { ...TO_1_05, maxFirmwareVersion: null }],
    ["is unknown", null],
    ["was left behind too", { ...TO_1_05, maxFirmwareVersion: "1.04" }],
  ])("judges an unwritten approval when the calibration before it %s", (_case, lastVerified) => {
    const calibration = deviceWith({ par: waitingToBeWritten(TO_1_05, lastVerified) });

    expect(outdatedCalibrationBlocks(calibration, "1.06")).toEqual([
      { name: "par", runId: RUN, madeFor: TO_1_05, isLastVerified: false, isWriteEnough: false },
    ]);
  });

  it("holds no firmware from before the run against the calibration it gave", () => {
    const calibration = deviceWith({ par: written(FROM_1_06) });

    expect(outdatedCalibrationBlocks(calibration, "1.05", BEFORE_THE_RUN)).toEqual([]);
    expect(outdatedCalibrationBlocks(calibration, "1.05", AFTER_THE_RUN)).toHaveLength(1);
    expect(outdatedCalibrationBlocks(calibration, "1.05")).toHaveLength(1);
  });

  it("holds it against a block from an earlier run", () => {
    const calibration = deviceWith({
      par: written(FROM_1_06),
      spec: written({ ...FROM_1_06, provenAt: "2026-08-01T10:00:00.000Z" }),
    });

    expect(outdatedCalibrationBlocks(calibration, "1.05", BEFORE_THE_RUN)).toMatchObject([
      { name: "spec" },
    ]);
  });

  it("offers the write of an approval whose run is newer than the firmware seen", () => {
    const only1_06 = { ...FROM_1_06, maxFirmwareVersion: "1.06" };
    const earlier = { ...TO_1_05, provenAt: "2026-08-01T10:00:00.000Z" };
    const calibration = deviceWith({ par: waitingToBeWritten(only1_06, earlier) });

    expect(outdatedCalibrationBlocks(calibration, "1.07", BEFORE_THE_RUN)).toMatchObject([
      { name: "par", isLastVerified: true, isWriteEnough: true },
    ]);
  });

  it("does not offer the write as enough when the approval is not known to fit either", () => {
    const outside = deviceWith({ par: waitingToBeWritten(TO_1_05) });
    const unknown = deviceWith({ par: waitingToBeWritten(null) });

    expect(outdatedCalibrationBlocks(outside, "1.06")).toMatchObject([{ isWriteEnough: false }]);
    expect(outdatedCalibrationBlocks(unknown, "1.06")).toMatchObject([{ isWriteEnough: false }]);
  });

  it("offers the write of a block still in force from before a later approval of another block", () => {
    const calibration = deviceWith({
      par: waitingToBeWritten(FROM_1_06),
      spec: { ...written(FROM_1_06), validFrom: "2026-09-02T10:05:00.000Z" },
    });

    expect(outdatedCalibrationBlocks(calibration, "1.06")).toEqual([
      { name: "par", runId: RUN, madeFor: TO_1_05, isLastVerified: true, isWriteEnough: true },
    ]);
  });

  it("marks only the blocks whose calibration left its range", () => {
    const calibration = deviceWith({ par: written(FROM_1_06), spec: written(TO_1_05) });

    expect(outdatedCalibrationBlocks(calibration, "1.06").map(({ name }) => name)).toEqual([
      "spec",
    ]);
  });

  it("marks nothing for an unknown range", () => {
    expect(outdatedCalibrationBlocks(deviceWith({ par: written(null) }), "9.0")).toEqual([]);
  });

  // A build from source is named after the last release in its history, so past the newest it
  // holds a later release, and below the oldest it does not hold that one.
  it("judges a build from source by the release it is named after", () => {
    const calibration = deviceWith({ par: written(TO_1_05) });

    expect(outdatedCalibrationBlocks(calibration, "1.05-3-g2a76435-dirty")).toEqual([]);
    expect(outdatedCalibrationBlocks(calibration, "1.06-3-g2a76435")).toHaveLength(1);
    expect(outdatedCalibrationBlocks(calibration, "g2a76435-dirty")).toEqual([]);
  });
});

describe("a version's firmware range in a definition body", () => {
  const body = {
    family: "minipar",
    name: "MiniPAR PAR calibration",
    captureProcedure: {
      instruments: [{ role: "dut" }],
      steps: [
        { kind: "read", series: "par", read: [{ instrument: "dut", command: "par", as: "par" }] },
      ],
    },
    script: "submit({})",
    outputSchema: { blocks: { par: { slope: { type: "number" } } } },
  };

  it("refuses a newest below the oldest when a definition is created", () => {
    const result = zCreateCalibrationDefinitionBody.safeParse({
      ...body,
      minFirmwareVersion: "1.06",
      maxFirmwareVersion: "1.05",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["maxFirmwareVersion"]);
  });

  it("accepts a range of one firmware, and a newest with no oldest", () => {
    const sameEnds = { ...body, minFirmwareVersion: "1.05", maxFirmwareVersion: "1.05" };

    expect(zCreateCalibrationDefinitionBody.safeParse(sameEnds).success).toBe(true);
    expect(
      zCreateCalibrationDefinitionBody.safeParse({ ...body, maxFirmwareVersion: "1.05" }).success,
    ).toBe(true);
  });

  it("refuses a newest below the oldest in one edit, and clears the newest with null", () => {
    expect(
      zUpdateCalibrationDefinitionBody.safeParse({
        minFirmwareVersion: "1.1.3",
        maxFirmwareVersion: "1.1.2",
      }).success,
    ).toBe(false);
    expect(zUpdateCalibrationDefinitionBody.parse({ maxFirmwareVersion: null })).toEqual({
      maxFirmwareVersion: null,
    });
  });
});
