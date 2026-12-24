import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { createCapabilities, createIotDevice, createIotDeviceDetail } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { IotDeviceLayoutContent } from "./iot-device-layout-content";

beforeEach(() => {
  vi.mocked(usePathname).mockReturnValue("/en-US/platform/devices/device-1/onboarding");
});

describe("IotDeviceLayoutContent", () => {
  it("lets a long unbroken device name wrap without widening the phone layout", () => {
    const { container } = render(
      <IotDeviceLayoutContent
        deviceId="device-1"
        device={createIotDeviceDetail({
          name: "AMBYTE_28:37:2F:FF:E7:04_WITH_A_LONG_UNBROKEN_SUFFIX",
        })}
      >
        <p>tab body</p>
      </IotDeviceLayoutContent>,
    );

    const heading = screen.getByRole("heading", { level: 1 });
    expect(container.firstElementChild).toHaveClass("min-w-0");
    expect(heading.parentElement).toHaveClass("min-w-0", "flex-1");
    expect(heading).toHaveClass("min-w-0", "break-words");
    expect(container.querySelector('[data-slot="device-status-summary"]')).toHaveClass(
      "w-full",
      "xl:w-auto",
    );
    expect(screen.getByText("tab body")).toBeInTheDocument();
  });

  it.each([
    ["minipar", false],
    ["multispeq", false],
    ["ambyte", true],
    ["generic", true],
  ] satisfies [IotDevice["deviceType"], boolean][])(
    "offers a %s the Credentials and Onboarding tabs: %s",
    (deviceType, hasBrokerTabs) => {
      render(
        <IotDeviceLayoutContent deviceId="device-1" device={createIotDeviceDetail({ deviceType })}>
          <p>tab body</p>
        </IotDeviceLayoutContent>,
      );

      const credentialsTab = screen.queryByRole("tab", {
        name: "iot.devices.detailTabs.credentials",
      });
      const onboardingTab = screen.queryByRole("tab", {
        name: "iot.devices.detailTabs.onboarding",
      });
      expect(credentialsTab !== null).toBe(hasBrokerTabs);
      expect(onboardingTab !== null).toBe(hasBrokerTabs);
    },
  );

  it("shows the Bench reference badge beside the status while the device is marked", () => {
    const { container } = render(
      <CalibrationFlagProvider isEnabled>
        <IotDeviceLayoutContent
          deviceId="device-1"
          device={createIotDeviceDetail({ benchReferenceAt: "2026-12-01T09:30:00.000Z" })}
        >
          <p>tab body</p>
        </IotDeviceLayoutContent>
      </CalibrationFlagProvider>,
    );

    const summary = container.querySelector('[data-slot="device-status-summary"]');
    expect(summary).toHaveTextContent("iot.devices.benchReference.label");
  });

  it("renames the device for someone who may manage it", async () => {
    const user = userEvent.setup();
    const update = server.mount(contract.iot.updateIotDevice, {
      body: createIotDevice({ id: "device-1", name: "Ambit 01" }),
    });
    render(
      <IotDeviceLayoutContent
        deviceId="device-1"
        device={createIotDeviceDetail({ id: "device-1", name: "Ambit Logger 01" })}
      >
        <p>tab body</p>
      </IotDeviceLayoutContent>,
    );

    await user.click(screen.getByRole("heading", { name: "Ambit Logger 01", level: 1 }));
    const field = screen.getByDisplayValue("Ambit Logger 01");
    await user.clear(field);
    await user.type(field, "Ambit 01");
    await user.click(screen.getByLabelText("Save"));

    await waitFor(() => {
      expect(update.called).toBe(true);
    });
    expect(update.params.deviceId).toBe("device-1");
    expect(update.body).toEqual({ name: "Ambit 01" });
  });

  it("says what failed when the new name is refused", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.updateIotDevice, {
      status: 403,
      body: { code: "FORBIDDEN", message: "You may not rename this device" },
    });
    render(
      <IotDeviceLayoutContent deviceId="device-1" device={createIotDeviceDetail({ name: "Ambit" })}>
        <p>tab body</p>
      </IotDeviceLayoutContent>,
    );

    await user.click(screen.getByRole("heading", { name: "Ambit", level: 1 }));
    await user.type(screen.getByDisplayValue("Ambit"), " 02");
    await user.click(screen.getByLabelText("Save"));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith({
        title: "iot.devices.detail.renameError",
        description: "You may not rename this device",
        variant: "destructive",
      });
    });
  });

  it("keeps the name read-only for someone who may not manage the device", async () => {
    const user = userEvent.setup();
    render(
      <IotDeviceLayoutContent
        deviceId="device-1"
        device={createIotDeviceDetail({
          name: "Ambit Logger 01",
          capabilities: createCapabilities({ canManage: false, canUpdate: false }),
        })}
      >
        <p>tab body</p>
      </IotDeviceLayoutContent>,
    );

    await user.click(screen.getByRole("heading", { name: "Ambit Logger 01", level: 1 }));

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
