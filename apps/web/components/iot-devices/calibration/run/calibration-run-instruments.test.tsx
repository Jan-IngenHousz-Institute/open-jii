import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import type { RunBenchInstrument } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationRunInstruments } from "./calibration-run-instruments";

const LAMP: RunBenchInstrument = {
  role: "lamp",
  connected: true,
  model: "kiprim-dc",
  identityLine: "KIPRIM,DC310S,25011669,FV:V5.2.0",
  acceptedByOperator: false,
};

describe("CalibrationRunInstruments", () => {
  it("lists each role with its model and the line its unit answered, firmware included", () => {
    render(<CalibrationRunInstruments instruments={[LAMP]} />);

    expect(screen.getByText("iot.calibration.run.benchInstruments")).toBeInTheDocument();
    expect(screen.getByText("lamp")).toBeInTheDocument();
    expect(screen.getByText("kiprim-dc")).toBeInTheDocument();
    expect(screen.getByText("KIPRIM,DC310S,25011669,FV:V5.2.0")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.instrumentAccepted")).toBeNull();
    expect(screen.queryByText("iot.calibration.run.instrumentSerial")).toBeNull();
    expect(screen.queryByText("iot.calibration.run.instrumentRevision")).toBeNull();
  });

  it("marks a unit the operator accepted for its role under another name", () => {
    render(
      <CalibrationRunInstruments
        instruments={[
          {
            role: "par_ref",
            connected: true,
            model: "minipar-reference",
            identityLine: "MiniPAR,1.1,1.05 | NoName",
            acceptedByOperator: true,
          },
        ]}
      />,
    );

    expect(screen.getByText("MiniPAR,1.1,1.05 | NoName")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.instrumentAccepted")).toBeInTheDocument();
  });

  it("shows a serial once the unit reported one", () => {
    render(<CalibrationRunInstruments instruments={[{ ...LAMP, serial: "25011669" }]} />);

    expect(screen.getByText("iot.calibration.run.instrumentSerial")).toBeInTheDocument();
  });

  it("names the declared instrument and the revision whose commands the run sent, in place of its internal model", () => {
    render(
      <CalibrationRunInstruments
        instruments={[
          {
            ...LAMP,
            model: "declared:6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
            identityLine: "RIGOL TECHNOLOGIES,DP832,DP8B123",
            declaration: {
              id: "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
              revision: 2,
              name: "Rigol lamp supply",
              isReference: false,
            },
          },
        ]}
      />,
    );

    expect(screen.getByText("Rigol lamp supply")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.instrumentRevision")).toBeInTheDocument();
    expect(screen.queryByText("declared:6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201")).toBeNull();
  });

  it("says which role the run went without", () => {
    render(
      <CalibrationRunInstruments instruments={[LAMP, { role: "emit_ref", connected: false }]} />,
    );

    expect(screen.getByText("emit_ref")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.instrumentMissing")).toBeInTheDocument();
  });
});
