import { describe, expect, it } from "vitest";

import { PRODUCTION_KEY_DIGEST } from "../virtual-ambyte/image-check.ts";
import { RigOptions } from "./rig-options.ts";

describe("RigOptions", () => {
  it("starts three healthy units on the agreed ports when nothing is given", () => {
    const { rig, fleet } = RigOptions.parse([]);

    expect(rig).toMatchObject({
      httpPort: 8930,
      mqttPort: 8931,
      downloadPort: 8932,
      minuteMs: 60_000,
      offerDelayMs: 3000,
      cancelDelayMs: 7000,
    });
    expect(fleet).toMatchObject({
      trustedKeyDigest: PRODUCTION_KEY_DIGEST,
      waits: { retryMs: 10_000, rebootMs: 2000, healthGateMs: 5000 },
    });
    expect(fleet.members).toEqual(
      ["001", "002", "003"].map((number) => ({
        thingName: `virtual-ambyte-${number}`,
        behaviour: "healthy",
      })),
    );
  });

  it("numbers counted units on, and gives named ones the names the platform knows", () => {
    const { fleet } = RigOptions.parse([
      "--",
      "--healthy=1",
      "--rolls-back=2",
      "--thing=seed-ambyte-gw-01=never-connects",
      "--thing=ambyte_28:37:2F:FF:E7:04=busy",
      "--prefix=unit",
    ]);

    expect(fleet.members).toEqual([
      { thingName: "seed-ambyte-gw-01", behaviour: "never-connects" },
      { thingName: "ambyte_28:37:2F:FF:E7:04", behaviour: "busy" },
      { thingName: "unit-001", behaviour: "healthy" },
      { thingName: "unit-002", behaviour: "rolls-back" },
      { thingName: "unit-003", behaviour: "rolls-back" },
    ]);
  });

  it("takes the waits of AWS in seconds", () => {
    const { rig } = RigOptions.parse([
      "--minute-seconds=6",
      "--offer-seconds=0.5",
      "--cancel-seconds=50",
    ]);

    expect(rig).toMatchObject({ minuteMs: 6000, offerDelayMs: 500, cancelDelayMs: 50_000 });
  });

  it("takes a key id the way the firmware repository writes it", () => {
    const digest = "ab".repeat(32);

    expect(RigOptions.parse([`--trusted-key=fw-rsa3072:${digest}`]).fleet.trustedKeyDigest).toBe(
      digest,
    );
  });

  it.each(["--refuses-signature=1", "--thing=unit=refuses-signature"])(
    "refuses %s on a version that checks no signature, and says why",
    (argument) => {
      expect(() => RigOptions.parse([argument, "--running-version=2.11.0"])).toThrow(
        "An Ambyte on 2.11.0 checks no signature, so it cannot refuse one.",
      );
      expect(RigOptions.parse([argument, "--running-version=v2.12.0"]).fleet.members).toHaveLength(
        1,
      );
    },
  );

  it.each(["--healthy=some", "--thing=seed-ambyte-gw-01", "--thing=a=sleepy", "--sleepy=1"])(
    "refuses %s",
    (argument) => {
      expect(() => RigOptions.parse([argument])).toThrow();
    },
  );
});
