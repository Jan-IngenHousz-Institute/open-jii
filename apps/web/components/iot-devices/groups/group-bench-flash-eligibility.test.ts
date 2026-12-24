import { createCapabilities, readOnlyCapabilities } from "@/test/factories";
import { describe, expect, it } from "vitest";

import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

import { credentialsEligibility, flashEligibility } from "./group-bench-flash-eligibility";

const MANAGER = createCapabilities();

describe("flashEligibility", () => {
  it("flashes an Ambit for someone who may flash it", () => {
    expect(flashEligibility("ambit", MANAGER)).toEqual({ kind: "eligible", family: "ambit" });
  });

  it("says a MultispeQ waits for its two-stage updater and a generic device has no JII firmware", () => {
    expect(flashEligibility("multispeq", MANAGER)).toEqual({
      kind: "ineligible",
      reason: "twoStageUpdater",
    });
    expect(flashEligibility("generic", MANAGER)).toEqual({
      kind: "ineligible",
      reason: "noFirmware",
    });
  });

  it("says a family whose bench flash is not switched on yet so", () => {
    expect(flashEligibility("minipar", MANAGER)).toEqual({
      kind: "ineligible",
      reason: "notSwitchedOn",
    });
  });

  it("flashes an Ambyte, whose bench flash is switched on", () => {
    expect(flashEligibility("ambyte", MANAGER)).toEqual({ kind: "eligible", family: "ambyte" });
  });

  it("waits for the device's access, and refuses someone who may only view it", () => {
    expect(flashEligibility("ambit", undefined)).toEqual({
      kind: "ineligible",
      reason: "readingAccess",
    });
    expect(flashEligibility("ambit", readOnlyCapabilities)).toEqual({
      kind: "ineligible",
      reason: "mayNotFlash",
    });
  });
});

describe("credentialsEligibility", () => {
  it("writes credentials to an Ambyte for someone who may flash it", () => {
    expect(credentialsEligibility("ambyte", MANAGER)).toEqual({
      kind: "eligible",
      family: "ambyte",
    });
  });

  const others: SensorFamily[] = ["ambit", "minipar", "multispeq", "generic"];

  it.each(others)(
    "says only an Ambyte takes credentials over the cable, for a %s",
    (deviceType) => {
      expect(credentialsEligibility(deviceType, MANAGER)).toEqual({
        kind: "ineligible",
        reason: "onlyAmbyte",
      });
    },
  );

  it("waits for the Ambyte's access, and refuses someone who may only view it", () => {
    expect(credentialsEligibility("ambyte", undefined)).toEqual({
      kind: "ineligible",
      reason: "readingAccess",
    });
    expect(credentialsEligibility("ambyte", readOnlyCapabilities)).toEqual({
      kind: "ineligible",
      reason: "mayNotFlash",
    });
  });
});
