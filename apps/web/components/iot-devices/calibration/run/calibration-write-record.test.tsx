import { createDeviceCalibration } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { CalibrationWriteRecord } from "./calibration-write-record";

const WRITTEN = {
  writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
  writeResults: { par: { verified: true } },
};

describe("CalibrationWriteRecord", () => {
  it("names the serial the written unit reported", () => {
    render(
      <CalibrationWriteRecord
        applied={createDeviceCalibration({ ...WRITTEN, writtenSerial: "a4cf12aa93b0" })}
      />,
    );

    expect(screen.getByText("iot.calibration.run.writtenSerial")).toBeInTheDocument();
    expect(screen.getByText("a4cf12aa93b0")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenSerialNone")).toBeNull();
  });

  it("says the written unit reported none", () => {
    render(<CalibrationWriteRecord applied={createDeviceCalibration({ ...WRITTEN })} />);

    expect(screen.getByText("iot.calibration.run.writtenSerialNone")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenSerial")).toBeNull();
  });

  it("says nothing about a unit before anything was written", () => {
    render(<CalibrationWriteRecord applied={createDeviceCalibration()} />);

    expect(screen.getByText("iot.calibration.run.writeNever")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.run.writtenSerialNone")).toBeNull();
  });
});
