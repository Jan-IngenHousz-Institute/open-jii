import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { createIotDeviceDetail } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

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
    expect(heading.parentElement).toHaveClass("min-w-0", "flex-1", "basis-full");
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
});
