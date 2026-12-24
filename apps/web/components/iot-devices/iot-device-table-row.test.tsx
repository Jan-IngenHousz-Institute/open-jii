import { createIotDevice } from "@/test/factories";
import { render, screen, userEvent } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { describe, expect, it, vi } from "vitest";

import type { IotDeviceWithConnectivity } from "@repo/api/domains/iot/iot.schema";
import { Table, TableBody } from "@repo/ui/components/table";

import { IotDeviceTableRow } from "./iot-device-table-row";

function renderRow(device: IotDeviceWithConnectivity, showOrganization = false) {
  return render(
    <Table>
      <TableBody>
        <IotDeviceTableRow device={device} showOrganization={showOrganization} />
      </TableBody>
    </Table>,
  );
}

describe("IotDeviceTableRow", () => {
  it("links the device name and shows its status", () => {
    renderRow(createIotDevice({ name: "Greenhouse 1", status: "active" }));

    expect(screen.getByRole("link", { name: "Greenhouse 1" })).toBeInTheDocument();
    expect(screen.getByText("iot.devices.status.provisioned")).toBeInTheDocument();
  });

  it("shows since-when in the last-seen cell for an online device", () => {
    renderRow(
      createIotDevice({
        name: "Greenhouse 1",
        connectivity: { connected: true, lastSeenAt: "2026-08-13T08:00:00.000Z" },
      }),
    );

    expect(screen.getByText("iot.devices.connectivity.onlineSince")).toBeInTheDocument();
  });

  it("shows the unknown last-seen fallback when the fleet index is unavailable", () => {
    renderRow(createIotDevice({ name: "Greenhouse 1", connectivity: null }));

    expect(screen.getByText("iot.devices.connectivity.unknown")).toBeInTheDocument();
  });

  it("names the device's organization, and the personal workspace by its word", () => {
    const { unmount } = renderRow(createIotDevice({ organizationName: "Plant Sensing Lab" }), true);
    expect(screen.getByRole("cell", { name: "Plant Sensing Lab" })).toBeInTheDocument();
    unmount();

    renderRow(createIotDevice({ organizationName: null }), true);
    expect(screen.getByRole("cell", { name: "organizations.picker.personal" })).toBeInTheDocument();
  });

  it("leaves the organization out for a reader with only one", () => {
    renderRow(createIotDevice({ organizationName: "Plant Sensing Lab" }));

    expect(screen.queryByText("Plant Sensing Lab")).not.toBeInTheDocument();
  });

  it("badges a private device, the way the other resource lists do", () => {
    renderRow(createIotDevice({ name: "Greenhouse 1", visibility: "private" }));

    expect(screen.getByText("resourceVisibility.privateStatus")).toBeInTheDocument();
  });

  it("leaves a public device unbadged", () => {
    renderRow(createIotDevice({ name: "Greenhouse 1", visibility: "public" }));

    // "Public" is the unremarkable default; only the exception is worth marking.
    expect(screen.queryByText("resourceVisibility.privateStatus")).not.toBeInTheDocument();
    expect(screen.queryByText("resourceVisibility.publicStatus")).not.toBeInTheDocument();
  });

  it("falls back to the serial number when the device is unnamed", () => {
    renderRow(createIotDevice({ name: null, deviceType: "multispeq", serialNumber: "SN-XYZ" }));

    // Name absent: the serial identifies the device where a shared product
    // name cannot distinguish forty unnamed units.
    expect(screen.getByRole("link", { name: "SN-XYZ" })).toBeInTheDocument();
  });

  it("falls back to the serial number for an unnamed generic device", () => {
    renderRow(createIotDevice({ name: null, deviceType: "generic", serialNumber: "SN-GEN" }));

    expect(screen.getByRole("link", { name: "SN-GEN" })).toBeInTheDocument();
  });

  it("shows measurement-device context for Ambit rows", () => {
    renderRow(createIotDevice({ name: null, deviceType: "ambit", serialNumber: "AMB-1" }));

    expect(screen.getByRole("link", { name: "AMB-1" })).toBeInTheDocument();
    expect(screen.getByText("iot.deviceIdentity.role.measurementDevice")).toBeInTheDocument();
  });

  it("shows gateway context for named Ambyte rows", () => {
    renderRow(createIotDevice({ name: "Field gateway", deviceType: "ambyte" }));

    expect(screen.getByRole("link", { name: "Field gateway" })).toBeInTheDocument();
    expect(screen.getByText("iot.deviceIdentity.role.gateway")).toBeInTheDocument();
    expect(screen.queryByText("iot.deviceIdentity.role.measurementDevice")).not.toBeInTheDocument();
  });

  it("navigates to the device when the row itself is clicked", async () => {
    const router = vi.mocked(useRouter)();
    const user = userEvent.setup();
    const device = createIotDevice({ name: "Field gateway", serialNumber: "SN-CLICK" });
    renderRow(device);

    await user.click(screen.getByText("SN-CLICK"));

    expect(router.push).toHaveBeenCalledWith(
      expect.stringContaining(`/platform/devices/${device.id}`),
    );
  });

  it("keeps link clicks from also triggering row navigation", async () => {
    const router = vi.mocked(useRouter)();
    const user = userEvent.setup();
    renderRow(createIotDevice({ name: "Field gateway", deviceType: "ambyte" }));

    const link = screen.getByRole("link", { name: "Field gateway" });
    link.addEventListener("click", (event) => event.preventDefault(), { once: true });
    await user.click(link);

    expect(router.push).not.toHaveBeenCalled();
  });

  it("leads the menu with issue-certificate for a registered device", async () => {
    const user = userEvent.setup();
    renderRow(createIotDevice({ status: "registered" }));

    await user.click(screen.getByRole("button", { name: "iot.devices.actions.more" }));

    expect(
      await screen.findByRole("menuitem", { name: /iot.devices.nextAction.issueCredentials/ }),
    ).toBeInTheDocument();
  });

  it("leads the menu with onboarding for an active device", async () => {
    const user = userEvent.setup();
    renderRow(createIotDevice({ status: "active" }));

    await user.click(screen.getByRole("button", { name: "iot.devices.actions.more" }));

    expect(
      await screen.findByRole("menuitem", { name: /iot.devices.nextAction.onboard/ }),
    ).toBeInTheDocument();
  });

  it("offers no next step for a device already bound to an experiment", async () => {
    const user = userEvent.setup();
    renderRow(createIotDevice({ status: "active", boundExperimentCount: 2 }));

    await user.click(screen.getByRole("button", { name: "iot.devices.actions.more" }));

    await screen.findByRole("menuitem", { name: /iot.devices.actions.view/ });
    expect(
      screen.queryByRole("menuitem", { name: /iot.devices.nextAction/ }),
    ).not.toBeInTheDocument();
  });

  it("offers no next step for a retired device, which is out of service", async () => {
    const user = userEvent.setup();
    renderRow(createIotDevice({ status: "retired" }));

    await user.click(screen.getByRole("button", { name: "iot.devices.actions.more" }));

    await screen.findByRole("menuitem", { name: /iot.devices.actions.view/ });
    expect(
      screen.queryByRole("menuitem", { name: /iot.devices.nextAction/ }),
    ).not.toBeInTheDocument();
  });

  it("offers no next step for a phone, which sets itself up", async () => {
    const user = userEvent.setup();
    renderRow(createIotDevice({ deviceType: "mobile" }));

    await user.click(screen.getByRole("button", { name: "iot.devices.actions.more" }));

    await screen.findByRole("menuitem", { name: /iot.devices.actions.view/ });
    expect(
      screen.queryByRole("menuitem", { name: /iot.devices.nextAction/ }),
    ).not.toBeInTheDocument();
  });

  it("offers no delete: the list payload cannot gate one", async () => {
    const user = userEvent.setup();
    renderRow(createIotDevice({ status: "active" }));

    await user.click(screen.getByRole("button", { name: "iot.devices.actions.more" }));

    await screen.findByRole("menuitem", { name: /iot.devices.actions.view/ });
    expect(screen.queryByRole("menuitem", { name: /iot.devices.actions.delete/ })).toBeNull();
  });
});
