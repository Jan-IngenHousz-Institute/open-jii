import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createCapabilities,
  createFlashAction,
  createIotDeviceDetail,
  createProvenFirmwareRange,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { FirmwareRecalibrationNotice } from "./firmware-recalibration-notice";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const TO_1_5 = createProvenFirmwareRange({
  minFirmwareVersion: "1.3.0",
  maxFirmwareVersion: "1.5.0",
});
const FROM_1_6 = createProvenFirmwareRange({ minFirmwareVersion: "1.6.0" });

function mountFlashedTo(version: string) {
  server.mount(contract.iot.listDeviceActions, {
    body: {
      items: [createFlashAction({ written: { tag: `v${version}`, version } })],
      page: 1,
      pageSize: 20,
      totalPages: 1,
      totalCount: 1,
    },
  });
  server.mount(contract.iot.getDeviceFirmwareHistory, { body: { versions: [] } });
  return server.mount(contract.iot.getActiveDeviceCalibration, {
    body: createActiveDeviceCalibration({
      blocks: {
        par: createActiveCalibrationBlock({ firmwareRange: TO_1_5 }),
        spec: createActiveCalibrationBlock({ firmwareRange: FROM_1_6 }),
      },
    }),
  });
}

function renderNotice({ canManage = true, isCalibrationEnabled = true } = {}) {
  return render(
    <CalibrationFlagProvider isEnabled={isCalibrationEnabled}>
      <FirmwareRecalibrationNotice
        device={createIotDeviceDetail({
          id: DEVICE_ID,
          capabilities: createCapabilities({ canManage }),
        })}
      />
    </CalibrationFlagProvider>,
  );
}

describe("FirmwareRecalibrationNotice", () => {
  it("names each calibration the flashed firmware leaves behind, and links to the tab", async () => {
    mountFlashedTo("1.6.0");
    renderNotice();

    expect(await screen.findByText("iot.calibration.recalibration.needed")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText("par")).toBeInTheDocument();
    expect(
      screen.getByText("iot.calibration.recalibration.reason:1.6.0:errors.firmwareRange.between"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "iot.calibration.recalibration.openCalibration" }),
    ).toHaveAttribute("href", `/en-US/platform/devices/${DEVICE_ID}/calibration`);
  });

  it("shows a viewer the mark without the way to calibrate", async () => {
    mountFlashedTo("1.6.0");
    renderNotice({ canManage: false });

    expect(await screen.findByText("iot.calibration.recalibration.needed")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each(["the flashes", "the calibration"])(
    "says that the check could not be made when %s could not be read",
    async (failed) => {
      mountFlashedTo("1.4.0");
      server.mount(
        failed === "the flashes"
          ? contract.iot.listDeviceActions
          : contract.iot.getActiveDeviceCalibration,
        { status: 500 },
      );
      renderNotice();

      expect(await screen.findByText("iot.calibration.recalibration.unread")).toBeInTheDocument();
      expect(screen.queryByText("iot.calibration.recalibration.needed")).not.toBeInTheDocument();
    },
  );

  // The server refuses the read while calibration is off, so it is not even asked.
  it("asks for nothing while calibration is off for the reader", async () => {
    const calibration = mountFlashedTo("1.6.0");
    const { container } = renderNotice({ isCalibrationEnabled: false });

    await waitFor(() => {
      expect(container).toBeEmptyDOMElement();
    });
    expect(calibration.called).toBe(false);
  });
});
