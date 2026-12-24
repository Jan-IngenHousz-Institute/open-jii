import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { createCapabilities, createIotDeviceDetail } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";

import { DeviceAboutCard } from "./device-about-card";

const ORGANIZATION_ID = "33333333-3333-4333-8333-333333333333";

const marked = createIotDeviceDetail({
  benchReferenceAt: "2026-12-01T09:30:00.000Z",
  benchReferenceBy: "22222222-2222-4222-8222-222222222222",
  benchReferenceByName: "Ada Lovelace",
});

function renderCard(canTransfer: boolean) {
  const device = createIotDeviceDetail({
    organizationId: ORGANIZATION_ID,
    organizationName: "Plant Sensing Lab",
    capabilities: createCapabilities({ canShare: false, canTransfer }),
  });
  render(<DeviceAboutCard device={device} />);
}

function transferButton() {
  return screen.queryByRole("button", { name: "organizations.transfer.action" });
}

describe("DeviceAboutCard", () => {
  beforeEach(() => {
    server.mount(contract.organizations.listMyOrganizations, { body: [] });
    vi.mocked(useFeatureFlagEnabled).mockReturnValue(true);
  });

  it("names the owning organization", () => {
    renderCard(false);

    expect(screen.getByText("organizations.owningOrganization")).toBeVisible();
    expect(screen.getByRole("link", { name: "Plant Sensing Lab" })).toBeVisible();
  });

  // Who holds `canTransfer` on a device, a phone's own included, is the server's to decide
  // and is tested there; the card only mirrors that answer behind the flag.
  it("shows Transfer when the server offers it and the flag is on", () => {
    renderCard(true);

    expect(transferButton()).toBeVisible();
  });

  it("hides Transfer when the server does not offer it", () => {
    renderCard(false);

    expect(transferButton()).not.toBeInTheDocument();
  });

  it("hides Transfer while the device-transfer flag is off", () => {
    vi.mocked(useFeatureFlagEnabled).mockReturnValue(false);

    renderCard(true);

    expect(useFeatureFlagEnabled).toHaveBeenCalledWith(FEATURE_FLAGS.DEVICE_TRANSFER);
    expect(transferButton()).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Plant Sensing Lab" })).toBeVisible();
  });

  it("hides Transfer while the flag is still loading", () => {
    vi.mocked(useFeatureFlagEnabled).mockReturnValue(undefined);

    renderCard(true);

    expect(transferButton()).not.toBeInTheDocument();
  });

  it("names who marked the device as a bench reference, and when", () => {
    render(
      <CalibrationFlagProvider isEnabled>
        <DeviceAboutCard device={marked} />
      </CalibrationFlagProvider>,
    );

    expect(screen.getByText("iot.devices.benchReference.label")).toBeInTheDocument();
    expect(
      screen.getByText("iot.devices.benchReference.setBy:Ada Lovelace:Dec 1, 2026"),
    ).toBeInTheDocument();
  });

  it("has no bench reference row on an unmarked device", () => {
    render(
      <CalibrationFlagProvider isEnabled>
        <DeviceAboutCard device={createIotDeviceDetail()} />
      </CalibrationFlagProvider>,
    );

    expect(screen.queryByText("iot.devices.benchReference.label")).not.toBeInTheDocument();
  });

  it("has no bench reference row without calibration, even on a marked device", () => {
    render(<DeviceAboutCard device={marked} />);

    expect(screen.queryByText("iot.devices.benchReference.label")).not.toBeInTheDocument();
  });
});
