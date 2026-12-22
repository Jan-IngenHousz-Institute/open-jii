import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { CalibrationRegisterUnit } from "./calibration-register-unit";

describe("CalibrationRegisterUnit", () => {
  it("says nothing for a unit the operator can see registered", () => {
    const device = createIotDevice({ deviceType: "minipar" });

    const { container } = render(
      <CalibrationRegisterUnit
        family="minipar"
        unit={{ kind: "registered", serial: device.serialNumber, device }}
        organizationId={null}
        name="MiniPAR 01"
        onRegistered={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("names the serial nobody registered and hands back the device it registers", async () => {
    const created = createIotDevice({ deviceType: "minipar", serialNumber: "FF:EE:DD:CC:BB:AA" });
    server.mount(contract.iot.registerIotDevice, { status: 201, body: created });
    const onRegistered = vi.fn();
    const user = userEvent.setup();

    render(
      <CalibrationRegisterUnit
        family="minipar"
        unit={{ kind: "unregistered", serial: "FF:EE:DD:CC:BB:AA", uncomparable: [] }}
        organizationId={null}
        name="MiniPAR 01"
        onRegistered={onRegistered}
      />,
    );

    expect(screen.getByText("iot.calibration.sitting.unregistered")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "iot.calibration.sitting.register" }));
    expect(screen.getByLabelText("iot.devices.dialog.serialLabel")).toHaveValue(
      "FF:EE:DD:CC:BB:AA",
    );
    // The dialog starts on the name the sitting gives this turn.
    expect(screen.getByLabelText("iot.devices.dialog.nameLabel")).toHaveValue("MiniPAR 01");
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() => expect(onRegistered).toHaveBeenCalledWith(created));
  });

  it("asks a MultispeQ no device fits for its full address", async () => {
    const user = userEvent.setup();

    render(
      <CalibrationRegisterUnit
        family="multispeq"
        unit={{ kind: "partial", reported: "aa:bb:cc:dd", fits: [] }}
        organizationId={null}
        name="MiniPAR 01"
        onRegistered={vi.fn()}
      />,
    );

    expect(screen.getByText("iot.calibration.sitting.registerHint")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "iot.calibration.sitting.register" }));

    expect(screen.getByText("iot.devices.dialog.multispeqReported")).toBeInTheDocument();
    expect(screen.getByLabelText("iot.devices.dialog.serialLabel")).toHaveValue("");
  });
});
