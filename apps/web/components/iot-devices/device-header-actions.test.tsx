import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { createIotDeviceDetail, readOnlyCapabilities } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type { IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { DeviceHeaderActions } from "./device-header-actions";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

function renderWithCalibration(ui: ReactElement) {
  return render(<CalibrationFlagProvider isEnabled>{ui}</CalibrationFlagProvider>);
}

describe("DeviceHeaderActions", () => {
  it("deletes through the overflow menu after a confirm, then leaves the page", async () => {
    const deleteSpy = server.mount(contract.iot.deleteIotDevice);
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID, name: "Doomed" });

    const { router } = render(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    await user.click(await screen.findByText("iot.devices.remove.title"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "iot.devices.actions.delete" }));

    await waitFor(() => {
      expect(deleteSpy.called).toBe(true);
    });
    expect(deleteSpy.params.deviceId).toBe(DEVICE_ID);
    await waitFor(() => {
      expect(router.push).toHaveBeenCalled();
    });
  });

  it("says to retire a device whose delete was refused for its calibration runs", async () => {
    server.mount(contract.iot.deleteIotDevice, {
      status: 409,
      body: {
        defined: false,
        code: "CONFLICT",
        status: 409,
        message: "A device with recorded calibration runs cannot be deleted. Retire it instead.",
        data: { code: "DEVICE_HAS_CALIBRATION_RUNS", details: { runCount: 2 } },
      },
    });
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID, name: "Calibrated" });

    const { router } = render(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    await user.click(await screen.findByText("iot.devices.remove.title"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "iot.devices.actions.delete" }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith({
        title: "iot.devices.remove.error",
        description: "errors.reason.DEVICE_HAS_CALIBRATION_RUNS:2",
        variant: "destructive",
      });
    });
    expect(toast).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("retires through the overflow menu after a confirm, and stays on the page", async () => {
    const retireSpy = server.mount(contract.iot.retireIotDevice, {
      body: createIotDeviceDetail({ id: DEVICE_ID, status: "retired" }),
    });
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID, name: "Field unit", status: "active" });

    const { router } = render(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    await user.click(await screen.findByText("iot.devices.actions.retire"));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("iot.devices.retire.title")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "iot.devices.actions.retire" }));

    await waitFor(() => {
      expect(retireSpy.called).toBe(true);
    });
    expect(retireSpy.params.deviceId).toBe(DEVICE_ID);
    // Retiring keeps the record, so the page stays; only delete leaves it.
    expect(router.push).not.toHaveBeenCalled();
  });

  it("offers reinstate instead of retire on a retired device", async () => {
    const reinstateSpy = server.mount(contract.iot.reinstateIotDevice, {
      body: createIotDeviceDetail({ id: DEVICE_ID, status: "registered" }),
    });
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID, status: "retired" });

    render(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    expect(screen.queryByText("iot.devices.actions.retire")).not.toBeInTheDocument();
    await user.click(await screen.findByText("iot.devices.actions.reinstate"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "iot.devices.actions.reinstate" }));

    await waitFor(() => {
      expect(reinstateSpy.called).toBe(true);
    });
    expect(reinstateSpy.params.deviceId).toBe(DEVICE_ID);
  });

  it.each([
    ["ambyte", "credentials"],
    ["minipar", "noCredentials"],
  ] satisfies [IotDeviceDetail["deviceType"], string][])(
    "tells a retired %s what reinstating leads to",
    async (deviceType, copy) => {
      const user = userEvent.setup();
      const device = createIotDeviceDetail({ id: DEVICE_ID, deviceType, status: "retired" });

      render(<DeviceHeaderActions device={device} />);

      await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
      await user.click(await screen.findByText("iot.devices.actions.reinstate"));

      expect(await screen.findByRole("alertdialog")).toHaveTextContent(
        `iot.devices.reinstate.confirm.${copy}`,
      );
    },
  );

  it("keeps the device in service and says so when retiring fails", async () => {
    server.mount(contract.iot.retireIotDevice, { status: 500 });
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID, status: "active" });

    render(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    await user.click(await screen.findByText("iot.devices.actions.retire"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "iot.devices.actions.retire" }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "iot.devices.retire.error", variant: "destructive" }),
      );
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("says so when reinstating fails", async () => {
    server.mount(contract.iot.reinstateIotDevice, { status: 400 });
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID, status: "retired" });

    render(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    await user.click(await screen.findByText("iot.devices.actions.reinstate"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "iot.devices.actions.reinstate" }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "iot.devices.reinstate.error", variant: "destructive" }),
      );
    });
  });

  it("closes the confirm without acting when cancelled", async () => {
    const retireSpy = server.mount(contract.iot.retireIotDevice);
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID, status: "active" });

    render(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    await user.click(await screen.findByText("iot.devices.actions.retire"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "common.cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(retireSpy.called).toBe(false);
  });

  it("marks the device as a bench reference straight from the menu", async () => {
    const markSpy = server.mount(contract.iot.markIotDeviceBenchReference, {
      body: createIotDeviceDetail({ id: DEVICE_ID, benchReferenceAt: "2026-12-01T09:30:00.000Z" }),
    });
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID });

    renderWithCalibration(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    expect(screen.queryByText("iot.devices.actions.unmarkBenchReference")).not.toBeInTheDocument();
    await user.click(await screen.findByText("iot.devices.actions.markBenchReference"));

    await waitFor(() => {
      expect(markSpy.called).toBe(true);
    });
    expect(markSpy.params.deviceId).toBe(DEVICE_ID);
    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith({ title: "iot.devices.benchReference.markSuccess" });
    });
  });

  it("offers to remove the mark on a marked device", async () => {
    const unmarkSpy = server.mount(contract.iot.unmarkIotDeviceBenchReference, {
      body: createIotDeviceDetail({ id: DEVICE_ID }),
    });
    const user = userEvent.setup();
    const device = createIotDeviceDetail({
      id: DEVICE_ID,
      benchReferenceAt: "2026-12-01T09:30:00.000Z",
    });

    renderWithCalibration(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    expect(screen.queryByText("iot.devices.actions.markBenchReference")).not.toBeInTheDocument();
    await user.click(await screen.findByText("iot.devices.actions.unmarkBenchReference"));

    await waitFor(() => {
      expect(unmarkSpy.called).toBe(true);
    });
    expect(unmarkSpy.params.deviceId).toBe(DEVICE_ID);
  });

  it("says so when marking fails", async () => {
    server.mount(contract.iot.markIotDeviceBenchReference, { status: 500 });
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID });

    renderWithCalibration(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    await user.click(await screen.findByText("iot.devices.actions.markBenchReference"));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "iot.devices.benchReference.markError",
          variant: "destructive",
        }),
      );
    });
  });

  it("offers no bench reference mark without calibration", async () => {
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID });

    render(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    expect(await screen.findByText("iot.devices.remove.title")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.actions.markBenchReference")).not.toBeInTheDocument();
  });

  it("offers no bench reference mark on a phone, which cannot be calibrated", async () => {
    const user = userEvent.setup();
    const device = createIotDeviceDetail({ id: DEVICE_ID, deviceType: "mobile" });

    renderWithCalibration(<DeviceHeaderActions device={device} />);

    await user.click(screen.getByRole("button", { name: /iot\.devices\.actions\.title/ }));
    expect(await screen.findByText("iot.devices.remove.title")).toBeInTheDocument();
    expect(screen.queryByText("iot.devices.actions.markBenchReference")).not.toBeInTheDocument();
  });

  it("renders nothing below manage — deleting tears down real AWS hardware", () => {
    const device = createIotDeviceDetail({
      id: DEVICE_ID,
      capabilities: { ...readOnlyCapabilities, canLeave: true },
    });

    const { container } = render(<DeviceHeaderActions device={device} />);

    expect(container).toBeEmptyDOMElement();
  });
});
