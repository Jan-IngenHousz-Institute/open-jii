import { createIotDevice } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { RegisterIotDeviceDialog } from "./register-iot-device-dialog";

describe("RegisterIotDeviceDialog", () => {
  it("registers a device and closes on success", async () => {
    const onOpenChange = vi.fn();
    const spy = server.mount(contract.iot.registerIotDevice, {
      body: createIotDevice({ serialNumber: "AA:BB:CC", deviceType: "ambyte" }),
    });
    const user = userEvent.setup();

    render(<RegisterIotDeviceDialog open onOpenChange={onOpenChange} />);

    expect(
      screen
        .getByRole("button", { name: "iot.devices.dialog.submit" })
        .querySelector(".lucide-plus"),
    ).toBeInTheDocument();
    await user.type(
      screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder"),
      "AA:BB:CC",
    );
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Ambyte" }));
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).toMatchObject({ serialNumber: "AA:BB:CC", deviceType: "ambyte" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "iot.devices.dialog.createSuccess",
        description: "iot.devices.dialog.createSuccessNext",
      }),
    );
  });

  it("names no certificate step for a MiniPAR, which never connects to the broker", async () => {
    server.mount(contract.iot.registerIotDevice, {
      body: createIotDevice({ serialNumber: "AA:BB:CC", deviceType: "minipar" }),
    });
    const user = userEvent.setup();

    render(<RegisterIotDeviceDialog open onOpenChange={vi.fn()} defaultDeviceType="minipar" />);

    expect(screen.getByText("iot.devices.dialog.description.noCredentials")).toBeInTheDocument();
    await user.type(
      screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder"),
      "AA:BB:CC",
    );
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        title: "iot.devices.dialog.createSuccess",
        description: undefined,
      }),
    );
  });

  it("promises no later certificate until a family that gets one is chosen", async () => {
    const user = userEvent.setup();

    render(<RegisterIotDeviceDialog open onOpenChange={vi.fn()} />);

    expect(screen.getByText("iot.devices.dialog.description.default")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Ambyte" }));

    expect(screen.getByText("iot.devices.dialog.description.credentials")).toBeInTheDocument();
  });

  it("says in its own words that another organization holds the serial, with no toast", async () => {
    server.mount(contract.iot.registerIotDevice, {
      status: 409,
      body: {
        defined: false,
        code: "CONFLICT",
        status: 409,
        message: "A device with serial number AA:BB:CC is registered to another organization.",
        data: { code: "SERIAL_IN_OTHER_ORGANIZATION", details: { serialNumber: "AA:BB:CC" } },
      },
    });
    const onOpenChange = vi.fn();
    const user = userEvent.setup();

    render(
      <RegisterIotDeviceDialog open onOpenChange={onOpenChange} defaultDeviceType="minipar" />,
    );

    await user.type(
      screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder"),
      "AA:BB:CC",
    );
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    expect(
      await screen.findByText("errors.reason.SERIAL_IN_OTHER_ORGANIZATION:AA:BB:CC"),
    ).not.toHaveClass("font-mono");
    expect(screen.getByRole("alert")).toHaveTextContent("iot.devices.dialog.createError");
    expect(toast).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("stays open while the request is pending, so a failure has somewhere to show", async () => {
    server.mount(contract.iot.registerIotDevice, { delay: "infinite" });
    const onOpenChange = vi.fn();
    const user = userEvent.setup();

    render(
      <RegisterIotDeviceDialog open onOpenChange={onOpenChange} defaultDeviceType="minipar" />,
    );

    await user.type(
      screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder"),
      "AA:BB:CC",
    );
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "iot.devices.dialog.submit" })).toBeDisabled(),
    );
    await user.keyboard("{Escape}");

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("opens again without the last refusal", async () => {
    server.mount(contract.iot.registerIotDevice, {
      status: 409,
      body: {
        defined: false,
        code: "CONFLICT",
        status: 409,
        message: "A device with serial number AA:BB:CC is registered to another organization.",
        data: { code: "SERIAL_IN_OTHER_ORGANIZATION", details: { serialNumber: "AA:BB:CC" } },
      },
    });
    const user = userEvent.setup();

    const { rerender } = render(
      <RegisterIotDeviceDialog open onOpenChange={vi.fn()} defaultDeviceType="minipar" />,
    );

    await user.type(
      screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder"),
      "AA:BB:CC",
    );
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    rerender(
      <RegisterIotDeviceDialog open={false} onOpenChange={vi.fn()} defaultDeviceType="minipar" />,
    );
    rerender(<RegisterIotDeviceDialog open onOpenChange={vi.fn()} defaultDeviceType="minipar" />);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not offer the mobile family, phones register themselves via the app", async () => {
    const user = userEvent.setup();

    render(<RegisterIotDeviceDialog open onOpenChange={vi.fn()} />);

    await user.click(screen.getByRole("combobox"));
    await screen.findByRole("option", { name: "Ambyte" });
    expect(screen.queryByRole("option", { name: "Mobile" })).not.toBeInTheDocument();
  });

  it("does not submit when required fields are empty", async () => {
    const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });
    const user = userEvent.setup();

    render(<RegisterIotDeviceDialog open onOpenChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    expect(await screen.findAllByText(/expected string to have >=1 characters/i)).not.toHaveLength(
      0,
    );
    expect(spy.called).toBe(false);
  });

  it("omits a blank name from the request body", async () => {
    const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });
    const user = userEvent.setup();

    render(<RegisterIotDeviceDialog open onOpenChange={vi.fn()} />);
    await user.type(screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder"), "AA:BB");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Ambyte" }));
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).not.toHaveProperty("name");
  });
});
