import { createCapabilities, readOnlyCapabilities } from "@/test/factories";
import { describe, expect, it } from "vitest";

import { flashEligibility } from "./group-bench-flash-eligibility";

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
    expect(flashEligibility("ambyte", MANAGER)).toEqual({
      kind: "ineligible",
      reason: "notSwitchedOn",
    });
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
