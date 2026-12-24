import { createMyOrganization, createSession, createUseSessionResult } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { DeviceExperiment } from "@repo/api/domains/iot/iot.schema";
import type { TransferableResourceType } from "@repo/api/domains/sharing/transfer-org/sharing-transfer-org.schema";
import { useSession } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { ResourceTransferDialog } from "./resource-transfer-dialog";

const DEVICE_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const LAB_ID = "11111111-1111-4111-8111-111111111111";
const PARTNER_ID = "22222222-2222-4222-8222-222222222222";

function boundExperiment(organizationId: string | null, name: string): DeviceExperiment {
  return {
    id: crypto.randomUUID(),
    name,
    status: "active",
    organizationId,
    addedAt: "2026-10-01T09:00:00.000Z",
  };
}

function renderDialog(resourceType: TransferableResourceType = "device") {
  render(
    <ResourceTransferDialog
      resourceType={resourceType}
      resourceId={DEVICE_ID}
      currentOrganizationId={LAB_ID}
      open
      onOpenChange={vi.fn()}
    />,
  );
}

async function chooseDestination(user: ReturnType<typeof userEvent.setup>, name: string) {
  const trigger = await screen.findByRole("combobox", {
    name: "organizations.transfer.targetLabel",
  });
  await waitFor(() => {
    expect(trigger).toBeEnabled();
  });
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name }));
}

describe("<ResourceTransferDialog /> for a device", () => {
  beforeEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
  });

  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  });

  it("says what a device leaves behind in place of the note every other resource gets", () => {
    server.mount(contract.organizations.listMyOrganizations, { body: [] });
    server.mount(contract.iot.listDeviceExperiments, { body: [] });

    renderDialog();

    expect(screen.getByText("organizations.transfer.deviceNote")).toBeVisible();
    expect(screen.queryByText("organizations.transfer.note")).not.toBeInTheDocument();
  });

  it("keeps the shared note for every other resource and reads no device experiments", async () => {
    server.mount(contract.organizations.listMyOrganizations, { body: [] });
    const spy = server.mount(contract.iot.listDeviceExperiments, { body: [] });

    renderDialog("macro");

    expect(screen.getByText("organizations.transfer.note")).toBeVisible();
    await waitFor(() => {
      expect(spy.called).toBe(false);
    });
  });

  it("counts only the current organization's experiments in the warning", async () => {
    server.mount(contract.organizations.listMyOrganizations, { body: [] });
    server.mount(contract.iot.listDeviceExperiments, {
      body: [
        boundExperiment(LAB_ID, "Soil Health"),
        boundExperiment(LAB_ID, "Canopy"),
        boundExperiment(PARTNER_ID, "Partner trial"),
      ],
    });

    renderDialog();

    expect(
      await screen.findByText("organizations.transfer.deviceExperimentsWarning:2"),
    ).toBeVisible();
  });

  it("gives no warning when the device serves none of the current organization's experiments", async () => {
    server.mount(contract.organizations.listMyOrganizations, { body: [] });
    const spy = server.mount(contract.iot.listDeviceExperiments, {
      body: [boundExperiment(PARTNER_ID, "Partner trial")],
    });

    renderDialog();

    await waitFor(() => {
      expect(spy.called).toBe(true);
    });
    expect(
      screen.queryByText(/organizations\.transfer\.deviceExperimentsWarning/),
    ).not.toBeInTheDocument();
  });

  it("does not promise a device's direct shares survive a move to the personal workspace", async () => {
    server.mount(contract.organizations.listMyOrganizations, {
      body: [createMyOrganization({ id: PARTNER_ID, name: "Personal", isPersonal: true })],
    });
    server.mount(contract.iot.listDeviceExperiments, { body: [] });

    const user = userEvent.setup();
    renderDialog();
    await chooseDestination(user, "organizations.picker.personal");

    expect(screen.getByText("organizations.transfer.devicePersonalNote")).toBeVisible();
    expect(screen.queryByText("organizations.transfer.personalNote")).not.toBeInTheDocument();
  });

  it("shows a refusal's reason code sentence through the shared error display", async () => {
    server.mount(contract.organizations.listMyOrganizations, {
      body: [createMyOrganization({ id: PARTNER_ID, name: "Partner Field Station" })],
    });
    server.mount(contract.iot.listDeviceExperiments, { body: [] });
    server.mount(contract.sharing.transferResourceOrganization, {
      status: 403,
      body: {
        defined: false,
        code: "FORBIDDEN",
        status: 403,
        message: "Only an owner or admin may move this",
        data: { code: "TRANSFER_NOT_SOURCE_ADMIN", details: {} },
      },
    });

    const user = userEvent.setup();
    renderDialog();
    await chooseDestination(user, "Partner Field Station");
    await user.click(screen.getByRole("button", { name: "organizations.transfer.confirm" }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "organizations.transfer.failed",
          variant: "destructive",
        }),
      );
    });
    const [{ description }] = vi.mocked(toast).mock.calls[0];
    render(<>{description}</>);
    expect(screen.getByText("errors.reason.TRANSFER_NOT_SOURCE_ADMIN")).not.toHaveClass(
      "font-mono",
    );
  });
});
