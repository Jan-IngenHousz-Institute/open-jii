import { createCalibrationDefinitionSummary } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { CalibrationDefinitionPicker } from "./calibration-definition-picker";

describe("CalibrationDefinitionPicker", () => {
  // A device keeps running version 1 until version 2 is released, so that is the number named.
  it("names the latest released version while the next one is a draft", () => {
    render(
      <CalibrationDefinitionPicker
        definitions={[
          createCalibrationDefinitionSummary({
            name: "PAR bench",
            version: 2,
            isDraft: true,
            latestReleasedVersion: 1,
          }),
        ]}
        isLoading={false}
        isError={false}
        selectedId={null}
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getByText("iot.calibration.runs.definition:1")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.runs.definition:2")).toBeNull();
  });
});
