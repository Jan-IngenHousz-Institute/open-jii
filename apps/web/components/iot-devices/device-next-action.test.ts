import { describe, expect, it } from "vitest";

import { zBrokerlessDeviceType } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import {
  deviceNeedsCredentials,
  deviceNextAction,
  familyHoldsCredentials,
} from "./device-next-action";

describe("deviceNextAction", () => {
  it("points a device without live credentials at the credentials tab", () => {
    expect(deviceNextAction({ status: "registered", deviceType: "ambyte" }, 0)).toBe(
      "issueCredentials",
    );
    expect(deviceNextAction({ status: "revoked", deviceType: "ambyte" }, 3)).toBe(
      "issueCredentials",
    );
  });

  it("points a credentialed but unbound device at onboarding", () => {
    expect(deviceNextAction({ status: "active", deviceType: "ambyte" }, 0)).toBe("onboard");
  });

  it("has nothing to say about a retired device, whatever it lacks", () => {
    expect(deviceNextAction({ status: "retired", deviceType: "ambyte" }, 0)).toBeNull();
  });

  it("has nothing to say about a fully set-up device", () => {
    expect(deviceNextAction({ status: "active", deviceType: "ambyte" }, 2)).toBeNull();
  });

  it("claims nothing while the binding count is still unknown", () => {
    expect(deviceNextAction({ status: "active", deviceType: "ambyte" }, null)).toBeNull();
    // Credentials do not depend on the count, so that step still shows.
    expect(deviceNextAction({ status: "registered", deviceType: "ambyte" }, null)).toBe(
      "issueCredentials",
    );
  });

  it("never suggests anything for a phone, which sets itself up", () => {
    expect(deviceNextAction({ status: "registered", deviceType: "mobile" }, 0)).toBeNull();
    expect(deviceNextAction({ status: "active", deviceType: "mobile" }, 0)).toBeNull();
  });

  it.each(zBrokerlessDeviceType.options)(
    "never suggests a step for a %s, which never connects to the broker",
    (deviceType) => {
      expect(deviceNextAction({ status: "registered", deviceType }, 0)).toBeNull();
      expect(deviceNextAction({ status: "revoked", deviceType }, 0)).toBeNull();
      expect(deviceNextAction({ status: "active", deviceType }, 0)).toBeNull();
    },
  );

  it("still points a generic device without a certificate at the credentials tab", () => {
    expect(deviceNextAction({ status: "registered", deviceType: "generic" }, 0)).toBe(
      "issueCredentials",
    );
  });
});

describe("familyHoldsCredentials", () => {
  it("holds for an Ambyte and a generic device only", () => {
    expect(familyHoldsCredentials("ambyte")).toBe(true);
    expect(familyHoldsCredentials("generic")).toBe(true);
    const withoutCredentials: IotDevice["deviceType"][] = [
      ...zBrokerlessDeviceType.options,
      "mobile",
    ];
    for (const deviceType of withoutCredentials) {
      expect(familyHoldsCredentials(deviceType)).toBe(false);
    }
  });
});

describe("deviceNeedsCredentials", () => {
  it("never counts a family that holds no credentials", () => {
    expect(deviceNeedsCredentials({ status: "registered", deviceType: "minipar" })).toBe(false);
    expect(deviceNeedsCredentials({ status: "registered", deviceType: "mobile" })).toBe(false);
    expect(deviceNeedsCredentials({ status: "revoked", deviceType: "ambyte" })).toBe(true);
  });
});
