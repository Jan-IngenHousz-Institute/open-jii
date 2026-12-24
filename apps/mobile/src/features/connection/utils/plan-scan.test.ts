import { describe, expect, it } from "vitest";

import { planScan } from "./plan-scan";

const PROTOCOL = [
  {
    _protocol_set_: [
      { pulses: [10], pulse_distance: [1000], pulsed_lights: [[3]], detectors: [[1]] },
    ],
  },
];

describe("planScan", () => {
  it("reads the schedule for a MultispeQ, in milliseconds", () => {
    const timing = planScan(PROTOCOL, { family: "multispeq" });
    expect(timing?.totalMs).toBe(10);
    expect(timing?.partial).toBe(false);
    expect(timing?.verified).toBe(false);
  });

  it("confirms the device version the schedule was checked against", () => {
    const device = {
      family: "multispeq",
      firmwareVersion: "3.211",
      raw: { device_version: "2" },
    };
    expect(planScan(PROTOCOL, device)?.verified).toBe(true);
  });

  it("does not guess for other sensors, text commands or an unknown device", () => {
    expect(planScan(PROTOCOL, { family: "ambit" })).toBeUndefined();
    expect(planScan("battery", { family: "multispeq" })).toBeUndefined();
    expect(planScan(undefined, { family: "multispeq" })).toBeUndefined();
    expect(planScan(PROTOCOL, undefined)).toBeUndefined();
  });
});
