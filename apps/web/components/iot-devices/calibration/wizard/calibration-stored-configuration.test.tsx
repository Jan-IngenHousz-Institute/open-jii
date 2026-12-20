import { render, screen } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { AmbitDeviceState } from "@repo/iot";

import { CalibrationStoredConfiguration } from "./calibration-stored-configuration";

const STATE: AmbitDeviceState = {
  family: "ambit",
  coefficients: {},
  spectralCalibration: { reported: false },
  isComplete: true,
};

describe("CalibrationStoredConfiguration", () => {
  it("says the unit restarts while it waits for it", () => {
    render(<CalibrationStoredConfiguration read={{ kind: "reading" }} onRetry={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent("iot.calibration.connect.restartReading");
  });

  it("ends a unit that never came back on its reason, with a way to try again", async () => {
    const onRetry = vi.fn();
    render(
      <CalibrationStoredConfiguration
        read={{ kind: "failed", message: "Response timeout" }}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText("iot.calibration.connect.restartFailed")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "iot.calibration.connect.restartRetry" }),
    );
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("confirms a whole configuration is on record", () => {
    render(
      <CalibrationStoredConfiguration read={{ kind: "read", state: STATE }} onRetry={vi.fn()} />,
    );

    expect(screen.getByText("iot.calibration.connect.restartRead")).toBeInTheDocument();
  });

  it("says when the unit stopped before it reported everything", () => {
    render(
      <CalibrationStoredConfiguration
        read={{ kind: "read", state: { ...STATE, isComplete: false } }}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("iot.calibration.connect.restartIncomplete")).toBeInTheDocument();
  });

  it("shows nothing for a unit that is not restarted", () => {
    render(<CalibrationStoredConfiguration read={{ kind: "notNeeded" }} onRetry={vi.fn()} />);

    expect(screen.queryByText(/iot\.calibration\.connect\.restart/)).toBeNull();
  });
});
