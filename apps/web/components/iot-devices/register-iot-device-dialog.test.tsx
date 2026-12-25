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
      expect.objectContaining({ title: "iot.devices.dialog.createSuccess" }),
    );
  });

  it("says why the platform refused, and stays open", async () => {
    const onOpenChange = vi.fn();
    server.mount(contract.iot.registerIotDevice, {
      status: 409,
      body: { code: "CONFLICT", message: "This serial number is already registered" },
    });
    const user = userEvent.setup();

    render(<RegisterIotDeviceDialog open onOpenChange={onOpenChange} />);
    await user.type(
      screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder"),
      "E8:F6:0A:B1:1D:D4",
    );
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Ambyte" }));
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "iot.devices.dialog.createError",
          description: "This serial number is already registered",
        }),
      ),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("asks for a MultispeQ's full address before it sends anything", async () => {
    const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });
    const user = userEvent.setup();

    render(<RegisterIotDeviceDialog open onOpenChange={vi.fn()} />);
    const serial = screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder");
    await user.type(serial, "1a2b3c4d");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "MultispeQ" }));
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    expect(await screen.findByText("iot.devices.dialog.multispeqAddress")).toBeInTheDocument();
    expect(spy.called).toBe(false);

    await user.clear(serial);
    await user.type(serial, "A0:B1:C2:D3:E4:F5");
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() => expect(spy.body).toMatchObject({ serialNumber: "A0:B1:C2:D3:E4:F5" }));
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
