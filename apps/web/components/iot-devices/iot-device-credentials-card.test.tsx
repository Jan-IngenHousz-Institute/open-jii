import { createIotDevice, createIotDeviceDetail } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { IotDeviceCredentialsCard } from "./iot-device-credentials-card";

vi.mock("@repo/ui/hooks/use-toast", () => ({ toast: vi.fn() }));

const CERT = {
  certificateId: "c1",
  certificateArn: "arn:c1",
  certificatePem: "PEM",
  publicKey: "PUB",
  privateKey: "KEY",
};

describe("IotDeviceCredentialsCard", () => {
  it("issues a certificate and shows the one-time bundle for a registered device", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.issueIotCredentials, { status: 201, body: CERT });
    render(<IotDeviceCredentialsCard device={createIotDeviceDetail({ status: "registered" })} />);

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.issue" }));

    await waitFor(() => {
      expect(screen.getByText("iot.devices.credentials.dialogTitle")).toBeInTheDocument();
    });
    expect(screen.getByText("iot.devices.credentials.certificate")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.credentials.publicKey")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.credentials.privateKey")).toBeInTheDocument();
    // Both root CAs are offered, like the AWS console.
    expect(screen.getByText("iot.devices.credentials.rootCa1")).toBeInTheDocument();
    expect(screen.getByText("iot.devices.credentials.rootCa3")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.credentials.downloadAll" }),
    ).toBeInTheDocument();
  });

  it.each(["ambyte", "generic"] satisfies IotDevice["deviceType"][])(
    "explains what issuing credentials does for a registered %s",
    (deviceType) => {
      render(
        <IotDeviceCredentialsCard
          device={createIotDeviceDetail({ status: "registered", deviceType })}
        />,
      );

      expect(
        screen.getByText(`iot.devices.credentials.registeredDescription.${deviceType}`),
      ).toBeInTheDocument();
    },
  );

  it("offers rotate and revoke for an active device", () => {
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({ status: "active", certificateId: "cert-x" })}
      />,
    );

    expect(
      screen.getByRole("button", { name: "iot.devices.credentials.rotate" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.credentials.revoke" }),
    ).toBeInTheDocument();
    expect(screen.getByText("cert-x")).toBeInTheDocument();
  });

  it("revokes an active device's certificate", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.revokeIotCredentials, {
      status: 200,
      body: createIotDevice({ status: "revoked" }),
    });
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({ status: "active", certificateId: "cert-x" })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.revoke" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "iot.devices.credentials.revoke" }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it("offers re-issue for a revoked device", () => {
    render(<IotDeviceCredentialsCard device={createIotDeviceDetail({ status: "revoked" })} />);

    expect(screen.getByText("iot.devices.credentials.revokedDescription")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "iot.devices.credentials.reissue" }),
    ).toBeInTheDocument();
  });

  it("rotates an active device's certificate after confirmation and shows the new bundle", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.rotateIotCredentials, { status: 201, body: CERT });
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({ status: "active", certificateId: "cert-x" })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.rotate" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("iot.devices.credentials.rotateConfirm")).toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("button", { name: "iot.devices.credentials.rotate" }),
    );

    await waitFor(() => {
      expect(screen.getByText("iot.devices.credentials.dialogTitle")).toBeInTheDocument();
    });
  });

  it("warns that a connected device will disconnect before rotating", async () => {
    const user = userEvent.setup();
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({
          status: "active",
          certificateId: "cert-x",
          connectivity: { connected: true, lastSeenAt: null },
        })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.rotate" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("iot.devices.credentials.disconnectWarning"),
    ).toBeInTheDocument();
  });

  it("skips the disconnect warning when the device is offline", async () => {
    const user = userEvent.setup();
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({
          status: "active",
          certificateId: "cert-x",
          connectivity: { connected: false, lastSeenAt: null },
        })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.revoke" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).queryByText("iot.devices.credentials.disconnectWarning"),
    ).not.toBeInTheDocument();
  });

  it("tells a retired device to be reinstated before anything is issued", () => {
    render(<IotDeviceCredentialsCard device={createIotDeviceDetail({ status: "retired" })} />);

    expect(screen.getByText("iot.devices.credentials.retiredDescription")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "iot.devices.credentials.issue" }),
    ).not.toBeInTheDocument();
  });

  it("guards the close while nothing was downloaded, then dismisses", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.issueIotCredentials, { status: 201, body: CERT });
    render(<IotDeviceCredentialsCard device={createIotDeviceDetail({ status: "registered" })} />);

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.issue" }));
    await screen.findByText("iot.devices.credentials.dialogTitle");

    // The private key is not stored; an untouched bundle does not close silently.
    await user.click(screen.getByRole("button", { name: "common.close" }));
    await screen.findByText("iot.devices.credentials.closeUnsavedTitle");
    await user.click(
      screen.getByRole("button", { name: "iot.devices.credentials.closeUnsavedConfirm" }),
    );

    await waitFor(() => {
      expect(screen.queryByText("iot.devices.credentials.dialogTitle")).not.toBeInTheDocument();
    });
  });

  it("shows an error toast when issuing fails", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.issueIotCredentials, { status: 500, body: { message: "Nope" } });
    render(<IotDeviceCredentialsCard device={createIotDeviceDetail({ status: "registered" })} />);

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.issue" }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
    });
  });

  it("says why issuing was refused, in the sentence written for its reason code", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.issueIotCredentials, {
      status: 400,
      body: {
        defined: false,
        code: "BAD_REQUEST",
        status: 400,
        message: "A MiniPAR never connects to the broker",
        data: { code: "FAMILY_NEVER_CONNECTS", details: { productName: "MiniPAR" } },
      },
    });
    render(<IotDeviceCredentialsCard device={createIotDeviceDetail({ status: "registered" })} />);

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.issue" }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith({
        title: "iot.devices.credentials.issueError",
        description: "errors.reason.FAMILY_NEVER_CONNECTS:MiniPAR",
        variant: "destructive",
      });
    });
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("says why rotating failed, under its own title", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.rotateIotCredentials, {
      status: 500,
      body: { defined: false, code: "INTERNAL_SERVER_ERROR", status: 500, message: "Nope" },
    });
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({ status: "active", certificateId: "cert-x" })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.rotate" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "iot.devices.credentials.rotate" }),
    );

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith({
        title: "iot.devices.credentials.rotateError",
        description: "Nope",
        variant: "destructive",
      });
    });
  });

  it("shows an error toast when revoking fails", async () => {
    const user = userEvent.setup();
    server.mount(contract.iot.revokeIotCredentials, { status: 500, body: { message: "Nope" } });
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({ status: "active", certificateId: "cert-x" })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "iot.devices.credentials.revoke" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "iot.devices.credentials.revoke" }),
    );

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
    });
  });

  it("says the credentials are not on the unit yet while its latest bench write has not succeeded", () => {
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({ status: "active", credentialsNotOnUnit: true })}
      />,
    );

    expect(screen.getByText("iot.devices.credentials.notOnUnit")).toBeInTheDocument();
  });

  it("says nothing about the unit once its credentials are on it, or were downloaded", () => {
    render(
      <IotDeviceCredentialsCard
        device={createIotDeviceDetail({ status: "active", credentialsNotOnUnit: false })}
      />,
    );

    expect(screen.queryByText("iot.devices.credentials.notOnUnit")).not.toBeInTheDocument();
  });
});
