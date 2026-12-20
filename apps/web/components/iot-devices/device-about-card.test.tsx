import { createCapabilities, createIotDeviceDetail } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";

import { DeviceAboutCard } from "./device-about-card";

const ORGANIZATION_ID = "33333333-3333-4333-8333-333333333333";

function renderCard(canTransfer: boolean, deviceType: "ambyte" | "mobile" = "ambyte") {
  const device = createIotDeviceDetail({
    deviceType,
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

  // The server decides who holds `canTransfer` on a device; the card mirrors its answer.
  it.each([
    ["an owner of the owning organization", true],
    ["an admin of the owning organization", true],
    ["a Can-edit holder once nobody in the owning organization can act", true],
    ["a Can-edit holder while the owning organization can still act", false],
    ["a viewer", false],
  ])("shows Transfer to %s only when the server offers it", (_who, canTransfer) => {
    renderCard(canTransfer);

    expect(transferButton() !== null).toBe(canTransfer);
  });

  it("shows no Transfer on a phone's own device, which the server never offers", () => {
    renderCard(false, "mobile");

    expect(transferButton()).not.toBeInTheDocument();
  });

  it("shows no Transfer while the device-transfer flag is off", () => {
    vi.mocked(useFeatureFlagEnabled).mockReturnValue(false);

    renderCard(true);

    expect(useFeatureFlagEnabled).toHaveBeenCalledWith(FEATURE_FLAGS.DEVICE_TRANSFER);
    expect(transferButton()).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Plant Sensing Lab" })).toBeVisible();
  });
});
