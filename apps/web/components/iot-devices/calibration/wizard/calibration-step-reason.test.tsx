import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { CalibrationStepReason } from "./calibration-step-reason";
import { flashOutcome } from "./session-unit";

describe("CalibrationStepReason", () => {
  it("says a flash stopped before anything was written, though the platform did not record it", () => {
    const outcome = flashOutcome({
      kind: "failed",
      reason: { code: "BOOTLOADER_NO_ANSWER", values: {} },
      step: "connect",
      isUnrecorded: true,
    });

    render(<>{outcome.status === "failed" && <CalibrationStepReason reason={outcome.reason} />}</>);

    expect(
      screen.getByText(
        "iot.devices.firmware.flashes.stoppedBeforeWriting:iot.devices.firmware.flashes.step.connect",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/errors\.reason\.BOOTLOADER_NO_ANSWER/)).toBeInTheDocument();
    expect(screen.getByText("iot.devices.firmware.flashes.notRecorded")).toBeInTheDocument();
  });
});
