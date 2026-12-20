import { createBenchInstrumentDeclaration } from "@/test/factories";
import { describe, expect, it } from "vitest";

import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";

import { readSources, setpointTargets } from "./rig-sources";

const BENCH: CaptureProcedure = {
  instruments: [
    { role: "dut" },
    { role: "lamp", handshake: "KIPRIM", model: "kiprim-dc" },
    { role: "par_ref", handshake: "Par_REF", model: "minipar-reference" },
  ],
  steps: [{ kind: "settle", ms: 1000 }],
};

describe("readSources", () => {
  // A supply drives and answers nothing, so a reading pointed at it has no command behind
  // it and fails at the bench rather than on the page.
  it("leaves out an instrument with nothing to read", () => {
    expect(readSources(BENCH, "minipar", []).map((source) => source.role)).toEqual([
      "dut",
      "par_ref",
    ]);
  });

  it("keeps the device even though its commands are only the documented ones", () => {
    const device = readSources(BENCH, "minipar", []).find((source) => source.role === "dut");

    expect(device?.isExhaustive).toBe(false);
  });
});

describe("setpointTargets", () => {
  it("offers the roles with something to drive, and not the ones without", () => {
    expect(setpointTargets(BENCH, "minipar", []).map((target) => target.role)).toEqual(["lamp"]);
  });
});

describe("a role that names a declared instrument", () => {
  const lamp = createBenchInstrumentDeclaration();
  const revisionTwo = {
    ...lamp.latestRevision,
    revision: 2,
    setpoints: [
      { name: "voltage_v", unit: "V", command: "VOLT {value}", min: 0, max: 30, decimals: 0 },
    ],
    readings: [{ name: "voltage_out", unit: "V", command: "MEAS:VOLT?", pattern: "^([-+0-9.]+)$" }],
  };
  const declaredBench = (revision: number): CaptureProcedure => ({
    instruments: [
      { role: "dut" },
      { role: "lamp", handshake: "RIGOL", declaration: { id: lamp.id, revision } },
    ],
    steps: [{ kind: "settle", ms: 1000 }],
  });

  it("reads its setpoints and readings from the revision it names, not another", () => {
    const declared = [lamp.latestRevision, revisionTwo];

    expect(setpointTargets(declaredBench(2), "minipar", declared)).toEqual([
      {
        role: "lamp",
        setpoints: [{ name: "voltage_v", unit: "V", min: 0, max: 30, integer: true }],
      },
    ]);
    expect(
      readSources(declaredBench(1), "minipar", declared).find((source) => source.role === "lamp"),
    ).toEqual({ role: "lamp", offered: ["current_out"], isExhaustive: true });
  });

  it("offers nothing to drive or read while its revision is not loaded", () => {
    expect(setpointTargets(declaredBench(2), "minipar", [lamp.latestRevision])).toEqual([]);
    expect(
      readSources(declaredBench(2), "minipar", []).find((source) => source.role === "lamp"),
    ).toEqual({ role: "lamp", offered: [], isExhaustive: false });
  });
});
