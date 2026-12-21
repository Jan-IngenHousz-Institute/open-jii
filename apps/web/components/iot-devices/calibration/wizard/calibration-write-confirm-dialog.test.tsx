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

  it("warns when a unit did not answer INFO for its serial, naming the firmware that does", () => {
    renderDialog({ unchecked: { reason: "unanswered", namesSerialFirmware: true } });

    expect(screen.getByText("iot.calibration.write.confirm.unanswered")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.write.ambitSerialFirmware")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
  });

  // The platform reads the serial of a unit asked when it connected, so one that did not say is
  // not a family it cannot read.
  it("warns that a unit asked when it connected did not report its serial, naming no firmware", () => {
    renderDialog({ unchecked: { reason: "unanswered", namesSerialFirmware: false } });

    expect(screen.getByText("iot.calibration.write.confirm.unanswered")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.write.ambitSerialFirmware")).toBeNull();
    expect(screen.queryByText("iot.calibration.write.confirm.unchecked")).toBeNull();
  });

  it("warns when the device's serial was registered before the unit reported one", () => {
    renderDialog({ unchecked: { reason: "uncomparable" } });

    expect(screen.getByText("iot.calibration.write.confirm.uncomparable")).toBeInTheDocument();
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
