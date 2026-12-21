import { render, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { CalibrationWriteConfirmDialog } from "./calibration-write-confirm-dialog";

function renderDialog(
  overrides: Partial<Parameters<typeof CalibrationWriteConfirmDialog>[0]> = {},
) {
  const onConfirm = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <CalibrationWriteConfirmDialog
      open
      onOpenChange={onOpenChange}
      deviceName="MiniPAR 02"
      serial="02:00:00:00:01:02"
      onConfirm={onConfirm}
      {...overrides}
    />,
  );
  return { onConfirm, onOpenChange };
}

describe("CalibrationWriteConfirmDialog", () => {
  it("names the device and its serial and asks the operator to check the unit", () => {
    renderDialog();

    expect(screen.getByText("iot.calibration.write.confirm.title")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.confirm.serial")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.confirm.body")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
  });

  it("warns when the platform cannot read the family's serial", () => {
    renderDialog({ unchecked: { reason: "unreadable", family: "MultispeQ" } });

    expect(screen.getByText("iot.calibration.write.confirm.unchecked")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.write.confirm.unanswered")).toBeNull();
  });

  it("warns when an Ambit was asked for its serial and did not answer, naming its firmware", () => {
    renderDialog({ unchecked: { reason: "unanswered", family: "ambit" } });

    expect(screen.getByText("iot.calibration.write.confirm.unanswered")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.ambitSerialFirmware")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
  });

  // The platform reads a MiniPAR's serial, so one that did not say is not a family it cannot read.
  it("warns that a MiniPAR did not report its serial, with no Ambit firmware hint", () => {
    renderDialog({ unchecked: { reason: "unanswered", family: "minipar" } });

    expect(screen.getByText("iot.calibration.write.confirm.unanswered")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.write.ambitSerialFirmware")).toBeNull();
    expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
  });

  it("writes only on Write", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderDialog();

    await user.click(screen.getByRole("button", { name: "iot.calibration.write.confirm.action" }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("closes on Cancel without writing", async () => {
    const user = userEvent.setup();
    const { onConfirm, onOpenChange } = renderDialog();

    await user.click(screen.getByRole("button", { name: "iot.calibration.cta.cancel" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
