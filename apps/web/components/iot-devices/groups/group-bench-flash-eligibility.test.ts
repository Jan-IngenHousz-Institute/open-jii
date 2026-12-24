import { createCapabilities, readOnlyCapabilities } from "@/test/factories";
import { ORPCError } from "@orpc/client";
import { describe, expect, it } from "vitest";

import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

import { credentialsEligibility, flashEligibility } from "./group-bench-flash-eligibility";
import type { DeviceAccessRead } from "./group-bench-flash-eligibility";

const read = (capabilities: ResourceCapabilities): DeviceAccessRead => ({
  data: { capabilities },
  error: null,
});

const MANAGER = read(createCapabilities());
const VIEWER = read(readOnlyCapabilities);
const READING: DeviceAccessRead = { data: undefined, error: null };

/** As the API client hands an error on: the oRPC error with the response's status. */
const refusedWith = (code: string, status: number): DeviceAccessRead => ({
  data: undefined,
  error: Object.assign(new ORPCError(code), { status }),
});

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

  it.each(["minipar", "ambyte"] as const)(
    "flashes a %s, whose bench flash is switched on",
    (family) => {
      expect(flashEligibility(family, MANAGER)).toEqual({ kind: "eligible", family });
    },
  );

  it("waits for the device's access, and refuses someone who may only view it", () => {
    expect(flashEligibility("ambit", READING)).toEqual({
      kind: "ineligible",
      reason: "readingAccess",
    });
    expect(flashEligibility("ambit", VIEWER)).toEqual({
      kind: "ineligible",
      reason: "mayNotFlash",
    });
  });
});

describe("flashEligibility for a device that was not read", () => {
  const forbidden = refusedWith("FORBIDDEN", 403);

  it.each([
    ["never opened", forbidden],
    ["may no longer open", { ...forbidden, data: MANAGER.data }],
  ])("refuses a device this person %s", (_name, refused) => {
    expect(flashEligibility("ambit", refused)).toEqual({
      kind: "ineligible",
      reason: "mayNotFlash",
    });
  });

  it("says the access was not read after any other failure, while nothing was read before", () => {
    const failed = refusedWith("INTERNAL_SERVER_ERROR", 500);

    expect(flashEligibility("ambit", failed)).toEqual({
      kind: "ineligible",
      reason: "accessNotRead",
    });
    expect(flashEligibility("ambit", { ...failed, data: MANAGER.data })).toEqual({
      kind: "eligible",
      family: "ambit",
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
    expect(credentialsEligibility("ambyte", READING)).toEqual({
      kind: "ineligible",
      reason: "readingAccess",
    });
    expect(credentialsEligibility("ambyte", VIEWER)).toEqual({
      kind: "ineligible",
      reason: "mayNotFlash",
    });
  });
});
