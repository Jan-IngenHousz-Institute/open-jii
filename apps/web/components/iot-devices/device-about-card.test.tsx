import { createIotDeviceDetail } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { DeviceAboutCard } from "./device-about-card";

describe("DeviceAboutCard", () => {
  it("names who marked the device as a bench reference, and when", () => {
    render(
      <DeviceAboutCard
        device={createIotDeviceDetail({
          benchReferenceAt: "2026-12-01T09:30:00.000Z",
          benchReferenceBy: "22222222-2222-4222-8222-222222222222",
          benchReferenceByName: "Ada Lovelace",
        })}
      />,
    );

    expect(screen.getByText("iot.devices.benchReference.label")).toBeInTheDocument();
    expect(screen.getByText(/^iot\.devices\.benchReference\.setBy/)).toHaveTextContent(
      "Ada Lovelace",
    );
  });

  it("has no bench reference row on an unmarked device", () => {
    render(<DeviceAboutCard device={createIotDeviceDetail()} />);

    expect(screen.queryByText("iot.devices.benchReference.label")).not.toBeInTheDocument();
  });
});
