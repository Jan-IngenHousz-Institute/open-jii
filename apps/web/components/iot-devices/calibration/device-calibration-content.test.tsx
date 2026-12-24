import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createCalibrationDefinitionSummary,
  createCalibrationRun,
  createCalibrationRunDetail,
  createCapabilities,
  createFlashAction,
  createIotDeviceDetail,
  createProvenFirmwareRange,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { ReadonlyURLSearchParams, useParams, useRouter, useSearchParams } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import DeviceCalibrationContent from "./device-calibration-content";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

function mountDevice(overrides: Parameters<typeof createIotDeviceDetail>[0] = {}) {
  server.mount(contract.iot.getIotDevice, {
    body: createIotDeviceDetail({ id: DEVICE_ID, deviceType: "minipar", ...overrides }),
  });
}

function mountFlashedTo(version: string) {
  return server.mount(contract.iot.listDeviceActions, {
    body: {
      items: [createFlashAction({ written: { tag: `v${version}`, version } })],
      page: 1,
      pageSize: 20,
      totalPages: 1,
      totalCount: 1,
    },
  });
}

describe("DeviceCalibrationContent", () => {
  beforeEach(() => {
    vi.mocked(useParams).mockReturnValue({ deviceId: DEVICE_ID });
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [createCalibrationDefinitionSummary({ family: "minipar" })],
    });
  });

  it("shows the calibration in force and the sessions on record", async () => {
    mountDevice();
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({ deviceId: DEVICE_ID }),
    });
    server.mount(contract.iot.listDeviceCalibrationRuns, {
      body: [createCalibrationRun({ deviceId: DEVICE_ID, status: "approved" })],
    });

    render(<DeviceCalibrationContent />);

    expect(await screen.findByText("0.96")).toBeInTheDocument();
    expect(await screen.findByText("iot.calibration.status.approved")).toBeInTheDocument();
  });

  it("marks a calibration the device's firmware left behind, with the way to a new one", async () => {
    mountDevice({ capabilities: createCapabilities({ canManage: true }) });
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({
        deviceId: DEVICE_ID,
        blocks: {
          par: createActiveCalibrationBlock({
            firmwareRange: createProvenFirmwareRange({ maxFirmwareVersion: "1.05" }),
          }),
        },
        benchFirmware: { version: "1.05", reportedAt: "2026-09-01T10:00:00.000Z" },
      }),
    });
    server.mount(contract.iot.listDeviceCalibrationRuns, { body: [] });
    mountFlashedTo("1.06");

    render(<DeviceCalibrationContent />);

    expect(await screen.findByText("iot.calibration.recalibration.needed")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "iot.calibration.recalibration.recalibrate" }),
    );
    expect(await screen.findByText("iot.calibration.choose.hint")).toBeInTheDocument();
  });

  // A write that failed may have left part of itself, so nothing says what the unit still holds.
  it("names the calibration last verified on the unit after a write that did not verify", async () => {
    mountDevice({ capabilities: createCapabilities({ canManage: true }) });
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({
        deviceId: DEVICE_ID,
        blocks: {
          par: createActiveCalibrationBlock({
            writeResult: { verified: false },
            firmwareRange: createProvenFirmwareRange({ minFirmwareVersion: "1.06" }),
            onDevice: {
              calibrationId: crypto.randomUUID(),
              firmwareRange: createProvenFirmwareRange({ maxFirmwareVersion: "1.05" }),
            },
          }),
        },
      }),
    });
    server.mount(contract.iot.listDeviceCalibrationRuns, { body: [] });
    mountFlashedTo("1.06");

    render(<DeviceCalibrationContent />);

    expect(
      await screen.findByText(
        "iot.calibration.recalibration.reasonLastVerified:1.06:errors.firmwareRange.upTo",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.active.unconfirmed")).toBeInTheDocument();
  });

  it("says when the check could not be made, beside the calibration in force", async () => {
    mountDevice();
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({ deviceId: DEVICE_ID }),
    });
    server.mount(contract.iot.listDeviceCalibrationRuns, { body: [] });
    server.mount(contract.iot.listDeviceActions, { status: 500 });

    render(<DeviceCalibrationContent />);

    expect(await screen.findByText("iot.calibration.recalibration.unread")).toBeInTheDocument();
    expect(screen.getByText("0.96")).toBeInTheDocument();
  });

  it("shows a failed session's error and a load failure of the list", async () => {
    mountDevice();
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    server.mount(contract.iot.listDeviceCalibrationRuns, {
      body: [
        createCalibrationRun({
          status: "compute_failed",
          errorMessage: "Coefficient 'par.slope' is above the allowed maximum",
        }),
      ],
    });

    const { unmount } = render(<DeviceCalibrationContent />);
    expect(await screen.findByText(/above the allowed maximum/)).toBeInTheDocument();
    unmount();

    server.mount(contract.iot.listDeviceCalibrationRuns, { status: 500 });
    render(<DeviceCalibrationContent />);
    expect(await screen.findByText("iot.calibration.loadError")).toBeInTheDocument();
  });

  // A finished session keeps the readings, the fit and the write outcome; the list only
  // carries its verdict, so the record has to be reachable from it, and from a link.
  it("opens a session on record from the list through the run parameter", async () => {
    const run = createCalibrationRun({ deviceId: DEVICE_ID, status: "approved" });
    mountDevice({ capabilities: createCapabilities({ canManage: true }) });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    server.mount(contract.iot.listDeviceCalibrationRuns, { body: [run] });

    render(<DeviceCalibrationContent />);

    await userEvent.click(await screen.findByRole("button", { name: /iot.calibration.status/ }));

    expect(useRouter().push).toHaveBeenCalledWith(
      `/en-US/platform/devices/${DEVICE_ID}/calibration?run=${run.id}`,
    );
  });

  it("opens the session the run parameter names, and goes back to the list without it", async () => {
    const run = createCalibrationRun({ deviceId: DEVICE_ID, status: "approved" });
    vi.mocked(useSearchParams).mockReturnValue(new ReadonlyURLSearchParams(`run=${run.id}`));
    mountDevice({ capabilities: createCapabilities({ canManage: true }) });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    server.mount(contract.iot.listDeviceCalibrationRuns, { body: [run] });
    server.mount(contract.iot.getRunDeviceCalibration, { body: null });
    server.mount(contract.iot.getCalibrationRun, {
      body: createCalibrationRunDetail({ id: run.id, deviceId: DEVICE_ID }),
    });

    render(<DeviceCalibrationContent />);

    expect(await screen.findByText("iot.calibration.run.title")).toBeInTheDocument();
    // Nothing invites a new session while a past one is being read.
    expect(screen.queryByRole("button", { name: "iot.calibration.cta.calibrate" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.run.back" }));

    expect(useRouter().push).toHaveBeenCalledWith(
      `/en-US/platform/devices/${DEVICE_ID}/calibration`,
    );
  });

  it("opens the wizard from the call to action for a manager", async () => {
    mountDevice({ capabilities: createCapabilities({ canManage: true }) });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    server.mount(contract.iot.listDeviceCalibrationRuns, { body: [] });

    render(<DeviceCalibrationContent />);

    const calibrate = await screen.findByRole("button", {
      name: "iot.calibration.cta.calibrate",
    });
    expect(screen.queryByText("iot.calibration.editAccessNeeded")).toBeNull();
    await userEvent.click(calibrate);

    expect(await screen.findByText("iot.calibration.choose.hint")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iot.calibration.cta.calibrate" })).toBeNull();
  });

  it("names the access needed in place of the call to action without Can edit", async () => {
    mountDevice({ capabilities: createCapabilities({ canManage: false }) });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    server.mount(contract.iot.listDeviceCalibrationRuns, { body: [] });

    render(<DeviceCalibrationContent />);

    expect(await screen.findByText("iot.calibration.active.none")).toBeInTheDocument();
    expect(screen.getByText("iot.calibration.editAccessNeeded")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iot.calibration.cta.calibrate" })).toBeNull();
  });

  // A phone or an edge device has no coefficients; a direct visit leaves.
  it("leaves the route for a family that cannot be calibrated", async () => {
    mountDevice({ deviceType: "mobile" });
    const router = useRouter();

    render(<DeviceCalibrationContent />);

    await vi.waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(`/en-US/platform/devices/${DEVICE_ID}`);
    });
  });
});
