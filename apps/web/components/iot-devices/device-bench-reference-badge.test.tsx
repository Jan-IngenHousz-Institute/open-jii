import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { DeviceBenchReferenceBadge } from "./device-bench-reference-badge";

const MARKED_AT = "2026-12-01T09:30:00.000Z";

describe("DeviceBenchReferenceBadge", () => {
  it("shows on a marked device", () => {
    render(
      <CalibrationFlagProvider isEnabled>
        <DeviceBenchReferenceBadge benchReferenceAt={MARKED_AT} />
      </CalibrationFlagProvider>,
    );

    expect(screen.getByText("iot.devices.benchReference.label")).toBeInTheDocument();
  });

  it("shows nothing on an unmarked device", () => {
    const { container } = render(
      <CalibrationFlagProvider isEnabled>
        <DeviceBenchReferenceBadge benchReferenceAt={null} />
      </CalibrationFlagProvider>,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing without calibration, even on a marked device", () => {
    const { container } = render(<DeviceBenchReferenceBadge benchReferenceAt={MARKED_AT} />);

    expect(container).toBeEmptyDOMElement();
  });
});
