import { createDeviceGroupDetail, createDeviceGroupMember } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type { IotDeviceGroupDetail } from "@repo/api/domains/iot/device-group/iot-device-group.schema";

import { DeviceGroupLayoutContent } from "./device-group-layout-content";

function renderLayout(group: IotDeviceGroupDetail) {
  render(
    <DeviceGroupLayoutContent groupId="g-1" group={group}>
      <p>tab body</p>
    </DeviceGroupLayoutContent>,
  );
}

describe("DeviceGroupLayoutContent", () => {
  it("renders the back link, heading, description, and children", () => {
    renderLayout(createDeviceGroupDetail({ name: "Greenhouse A", description: "North wing" }));

    const backLink = screen.getByText("iot.groups.backToDevices").closest("a");
    expect(backLink).toHaveAttribute("href", "/en-US/platform/devices");

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Greenhouse A");
    expect(screen.getByText("North wing")).toBeInTheDocument();
    expect(screen.getByText("tab body")).toBeInTheDocument();
  });

  it("omits the description paragraph when there is none", () => {
    renderLayout(createDeviceGroupDetail({ name: "Field campaign", description: null }));

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.parentElement?.querySelectorAll("p")).toHaveLength(0);
  });

  it("offers a group of one Ambyte and two Ambits the Credentials and Onboarding tabs", async () => {
    server.mount(contract.iot.listIotDeviceGroupMembers, {
      body: [
        createDeviceGroupMember({ deviceType: "ambyte" }),
        createDeviceGroupMember({ deviceType: "ambit" }),
        createDeviceGroupMember({ deviceType: "ambit" }),
      ],
    });

    renderLayout(createDeviceGroupDetail());

    expect(
      await screen.findByRole("tab", { name: "iot.devices.detailTabs.credentials" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: "iot.devices.detailTabs.onboarding" }),
    ).toBeInTheDocument();
  });
});
