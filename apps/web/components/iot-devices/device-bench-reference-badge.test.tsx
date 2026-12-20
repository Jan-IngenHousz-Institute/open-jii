import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { DeviceBenchReferenceBadge } from "./device-bench-reference-badge";

describe("DeviceBenchReferenceBadge", () => {
  it("shows on a marked device", () => {
    render(<DeviceBenchReferenceBadge benchReferenceAt="2026-12-01T09:30:00.000Z" />);

    expect(screen.getByText("iot.devices.benchReference.label")).toBeInTheDocument();
  });

  it("shows nothing on an unmarked device", () => {
    const { container } = render(<DeviceBenchReferenceBadge benchReferenceAt={null} />);

    expect(container).toBeEmptyDOMElement();
  });
});
