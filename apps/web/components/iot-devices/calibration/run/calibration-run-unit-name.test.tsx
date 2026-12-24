import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { CalibrationRunUnitName } from "./calibration-run-unit-name";

describe("CalibrationRunUnitName", () => {
  it("shows the name the unit held before the write and the one it read back after", () => {
    render(<CalibrationRunUnitName unitName={{ before: "AmbitV003", after: "Ambit 07" }} />);

    expect(screen.getByText("iot.calibration.run.unitName")).toBeInTheDocument();
    expect(screen.getByText("AmbitV003")).toBeInTheDocument();
    expect(screen.getByText("Ambit 07")).toBeInTheDocument();
  });

  it("says so when the unit reported no name before the write", () => {
    render(<CalibrationRunUnitName unitName={{ before: null, after: "Ambit 07" }} />);

    expect(screen.getByText("iot.calibration.run.unitNameNone")).toBeInTheDocument();
  });
});
