import { createIotDevice, createMyOrganization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { useRouter } from "next/navigation";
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

  describe("the variant that stays on the page", () => {
    const ORGANIZATION_ID = "0b6c4c0e-4d0a-4f3c-9a3e-2f5d7c1b8a90";

    async function submit(user: ReturnType<typeof userEvent.setup>) {
      await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));
    }

    it("hands the new device back and opens no other page", async () => {
      const created = createIotDevice({ id: "new-1", deviceType: "minipar" });
      server.mount(contract.iot.registerIotDevice, { body: created });
      const onRegistered = vi.fn();
      const onOpenChange = vi.fn();
      const user = userEvent.setup();

      render(
        <RegisterIotDeviceDialog
          open
          onOpenChange={onOpenChange}
          defaultSerialNumber="A4:CF:12:AA:93:B0"
          defaultDeviceType="minipar"
          onRegistered={onRegistered}
        />,
      );
      await submit(user);

      await waitFor(() => expect(onRegistered).toHaveBeenCalledWith(created));
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(vi.mocked(useRouter)().push).not.toHaveBeenCalled();
    });

    it("puts the device in the organization its caller fixed, and offers no other", async () => {
      server.mount(contract.organizations.listMyOrganizations, {
        body: [
          createMyOrganization({ id: "org-personal", isPersonal: true, role: "owner" }),
          createMyOrganization({ id: ORGANIZATION_ID, isPersonal: false, role: "member" }),
        ],
      });
      const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });
      const user = userEvent.setup();

      render(
        <RegisterIotDeviceDialog
          open
          onOpenChange={vi.fn()}
          defaultSerialNumber="A4:CF:12:AA:93:B0"
          defaultDeviceType="minipar"
          organizationId={ORGANIZATION_ID}
          onRegistered={vi.fn()}
        />,
      );
      await submit(user);

      await waitFor(() => expect(spy.called).toBe(true));
      expect(spy.body).toMatchObject({ organizationId: ORGANIZATION_ID });
      expect(screen.queryByLabelText("organizations.picker.label")).toBeNull();
    });

    // Another organization's unit is refused in words that name nobody.
    it("says a unit registered to another organization belongs to someone to ask", async () => {
      server.mount(contract.iot.registerIotDevice, {
        status: 409,
        body: {
          defined: false,
          code: "CONFLICT",
          status: 409,
          message: "Registered elsewhere",
          data: {
            code: "SERIAL_IN_OTHER_ORGANIZATION",
            details: { serialNumber: "A4:CF:12:AA:93:B0" },
          },
        },
      });
      const onRegistered = vi.fn();
      const onOpenChange = vi.fn();
      const user = userEvent.setup();

      render(
        <RegisterIotDeviceDialog
          open
          onOpenChange={onOpenChange}
          defaultSerialNumber="A4:CF:12:AA:93:B0"
          defaultDeviceType="minipar"
          onRegistered={onRegistered}
        />,
      );
      await user.type(screen.getByLabelText("iot.devices.dialog.nameLabel"), "Bench unit");
      await submit(user);

      expect(
        await screen.findByText("errors.reason.SERIAL_IN_OTHER_ORGANIZATION:A4:CF:12:AA:93:B0"),
      ).not.toHaveClass("font-mono");
      expect(screen.getByText("iot.devices.dialog.createError")).toBeInTheDocument();
      expect(onRegistered).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
      expect(screen.getByLabelText("iot.devices.dialog.serialLabel")).toHaveValue(
        "A4:CF:12:AA:93:B0",
      );
      expect(screen.getByLabelText("iot.devices.dialog.nameLabel")).toHaveValue("Bench unit");
    });

    it("says a unit the organization already holds is there to find", async () => {
      server.mount(contract.iot.registerIotDevice, {
        status: 409,
        body: {
          defined: false,
          code: "CONFLICT",
          status: 409,
          message: "Already registered",
          data: {
            code: "SERIAL_ALREADY_REGISTERED",
            details: { serialNumber: "a4cf12aa93b0" },
          },
        },
      });
      const user = userEvent.setup();

      render(
        <RegisterIotDeviceDialog
          open
          onOpenChange={vi.fn()}
          defaultSerialNumber="a4cf12aa93b0"
          defaultDeviceType="minipar"
          onRegistered={vi.fn()}
        />,
      );
      await submit(user);

      expect(
        await screen.findByText("errors.reason.SERIAL_ALREADY_REGISTERED:a4cf12aa93b0"),
      ).toBeInTheDocument();
    });

    it("words a refusal without a reason code itself, not in the server's message", async () => {
      server.mount(contract.iot.registerIotDevice, {
        status: 403,
        body: {
          defined: false,
          code: "FORBIDDEN",
          status: 403,
          message: "You are not a member of this organization",
        },
      });
      const user = userEvent.setup();

      render(
        <RegisterIotDeviceDialog
          open
          onOpenChange={vi.fn()}
          defaultSerialNumber="A4:CF:12:AA:93:B0"
          defaultDeviceType="minipar"
          onRegistered={vi.fn()}
        />,
      );
      await submit(user);

      expect(await screen.findByText("iot.devices.dialog.createError")).toBeInTheDocument();
      expect(screen.queryByText(/not a member/)).not.toBeInTheDocument();
    });

    it("says that openJII could not be reached when the request got no answer", async () => {
      server.use(http.post("*/devices", () => HttpResponse.error()));
      const onOpenChange = vi.fn();
      const onRegistered = vi.fn();
      const user = userEvent.setup();

      render(
        <RegisterIotDeviceDialog
          open
          onOpenChange={onOpenChange}
          defaultSerialNumber="A4:CF:12:AA:93:B0"
          defaultDeviceType="minipar"
          onRegistered={onRegistered}
        />,
      );
      await submit(user);

      expect(await screen.findByText("errors.unreachable")).toBeInTheDocument();
      expect(screen.getByText("iot.devices.dialog.createError")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "iot.devices.dialog.submit" })).toBeEnabled();
      expect(onRegistered).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
    });
  });

  describe("a MultispeQ, which reports four bytes of its address", () => {
    function renderMultispeq(reportedAddressPart?: string) {
      render(
        <RegisterIotDeviceDialog
          open
          onOpenChange={vi.fn()}
          defaultDeviceType="multispeq"
          reportedAddressPart={reportedAddressPart}
          onRegistered={vi.fn()}
        />,
      );
    }

    async function register(user: ReturnType<typeof userEvent.setup>, serial: string) {
      await user.type(screen.getByLabelText("iot.devices.dialog.serialLabel"), serial);
      await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));
    }

    it("names the bytes the unit reported and asks for the full address", async () => {
      renderMultispeq("aa:bb:cc:dd");

      expect(await screen.findByText("iot.devices.dialog.multispeqReported")).toBeInTheDocument();
      expect(screen.getByLabelText("iot.devices.dialog.serialLabel")).toHaveValue("");
    });

    it("refuses the four bytes as a serial", async () => {
      const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });
      const user = userEvent.setup();
      renderMultispeq("aa:bb:cc:dd");

      await register(user, "aa:bb:cc:dd");

      expect(await screen.findByText("iot.devices.dialog.multispeqAddress")).toBeInTheDocument();
      expect(spy.called).toBe(false);
    });

    it("refuses an address that neither starts nor ends with the reported bytes", async () => {
      const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });
      const user = userEvent.setup();
      renderMultispeq("aa:bb:cc:dd");

      await register(user, "11:aa:bb:cc:dd:22");

      expect(
        await screen.findByText("iot.devices.dialog.multispeqAddressPart"),
      ).toBeInTheDocument();
      expect(spy.called).toBe(false);
    });

    it.each(["AA:BB:CC:DD:E4:F5", "a0:b1:aa:bb:cc:dd"])(
      "registers %s, which holds the reported bytes at one end",
      async (address) => {
        const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });
        const user = userEvent.setup();
        renderMultispeq("aa:bb:cc:dd");

        await register(user, address);

        await waitFor(() => expect(spy.called).toBe(true));
        expect(spy.body).toMatchObject({ serialNumber: address, deviceType: "multispeq" });
      },
    );

    it("asks for six bytes from the Devices page too, where no unit reported any", async () => {
      const spy = server.mount(contract.iot.registerIotDevice, { body: createIotDevice() });
      const user = userEvent.setup();
      renderMultispeq();

      await register(user, "MSQ-0001");

      expect(await screen.findByText("iot.devices.dialog.multispeqAddress")).toBeInTheDocument();
      expect(spy.called).toBe(false);
    });
  });
});
