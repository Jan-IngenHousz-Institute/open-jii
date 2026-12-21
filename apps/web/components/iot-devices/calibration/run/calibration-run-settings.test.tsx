import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { CalibrationRunSettings } from "./calibration-run-settings";

describe("CalibrationRunSettings", () => {
  it("lists each setting by name and value", () => {
    render(<CalibrationRunSettings settings={{ fixture_id: "FX-07", lamp_output: 1500 }} />);

    expect(screen.getByText("iot.calibration.run.runSettings")).toBeInTheDocument();
    expect(screen.getByText("fixture_id")).toBeInTheDocument();
    expect(screen.getByText("FX-07")).toBeInTheDocument();
    expect(screen.getByText("lamp_output")).toBeInTheDocument();
    expect(screen.getByText("1500")).toBeInTheDocument();
  });

  it("shows a number with every digit it was submitted with", () => {
    render(<CalibrationRunSettings settings={{ lamp_output: 1523.456789 }} />);

    expect(screen.getByText("1523.456789")).toBeInTheDocument();
  });

  it("says true or false in the reader's language", () => {
    render(<CalibrationRunSettings settings={{ dark_corrected: true, shutter_open: false }} />);

    expect(screen.getByText("iot.calibration.run.settingTrue")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.run.settingFalse")).toBeInTheDocument();
    expect(screen.queryByText("true")).toBeNull();
    expect(screen.queryByText("false")).toBeNull();
  });

  // Rows stored before names were capped can hold an empty name or one padded with spaces.
  it("quotes a name that is empty or padded with spaces, so it reads apart from its neighbours", () => {
    render(<CalibrationRunSettings settings={{ lamp: 1500, " lamp ": 1800, " ": 123, "": 7 }} />);

    expect(screen.getByText("lamp")).toBeInTheDocument();
    expect(screen.getByText('" lamp "')).toBeInTheDocument();
    expect(screen.getByText('" "')).toBeInTheDocument();
    expect(screen.getByText('""')).toBeInTheDocument();
  });
});
