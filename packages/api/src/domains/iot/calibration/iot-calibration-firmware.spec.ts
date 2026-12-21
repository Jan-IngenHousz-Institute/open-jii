import { describe, expect, it } from "vitest";

import {
  compareFirmwareVersions,
  firmwareCeilingIssue,
  firmwareFloorIssue,
  firmwareRangeIssue,
  zCreateCalibrationDefinitionBody,
  zUpdateCalibrationDefinitionBody,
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
