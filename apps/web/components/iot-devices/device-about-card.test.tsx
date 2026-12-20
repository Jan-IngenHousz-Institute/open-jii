import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { createIotDeviceDetail } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { DeviceAboutCard } from "./device-about-card";

const marked = createIotDeviceDetail({
  benchReferenceAt: "2026-12-01T09:30:00.000Z",
  benchReferenceBy: "22222222-2222-4222-8222-222222222222",
  benchReferenceByName: "Ada Lovelace",
});

describe("DeviceAboutCard", () => {
  it("names who marked the device as a bench reference, and when", () => {
    render(
      <CalibrationFlagProvider isEnabled>
        <DeviceAboutCard device={marked} />
      </CalibrationFlagProvider>,
    );

    expect(screen.getByText("iot.devices.benchReference.label")).toBeInTheDocument();
    expect(
      screen.getByText("iot.devices.benchReference.setBy:Ada Lovelace:Dec 1, 2026"),
    ).toBeInTheDocument();
  });

  it("has no bench reference row on an unmarked device", () => {
    render(
      <CalibrationFlagProvider isEnabled>
        <DeviceAboutCard device={createIotDeviceDetail()} />
      </CalibrationFlagProvider>,
    );

    expect(screen.queryByText("iot.devices.benchReference.label")).not.toBeInTheDocument();
  });

  it("has no bench reference row without calibration, even on a marked device", () => {
    render(<DeviceAboutCard device={marked} />);

    expect(screen.queryByText("iot.devices.benchReference.label")).not.toBeInTheDocument();
  });
});
