import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createProvenFirmwareRange,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { FirmwareFlashRangeWarning } from "./firmware-flash-range-warning";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";

function mountCalibration() {
  return server.mount(contract.iot.getActiveDeviceCalibration, {
    body: createActiveDeviceCalibration({
      blocks: {
        par: createActiveCalibrationBlock({
          firmwareRange: createProvenFirmwareRange({
            minFirmwareVersion: "1.3.0",
            maxFirmwareVersion: "1.5.0",
          }),
        }),
        led: createActiveCalibrationBlock({ firmwareRange: null }),
        spec: createActiveCalibrationBlock({
          firmwareRange: createProvenFirmwareRange({ minFirmwareVersion: "9.0" }),
        }),
      },
    }),
  });
}

function renderWarning(releaseVersion: string) {
  return render(
    <CalibrationFlagProvider isEnabled>
      <FirmwareFlashRangeWarning deviceId={DEVICE_ID} releaseVersion={releaseVersion} />
    </CalibrationFlagProvider>,
  );
}

describe("FirmwareFlashRangeWarning", () => {
  it.each(["v1.6.0", "v1.2.0", "v1.6.0-rc.1"])(
    "names the calibration a flash of %s would leave behind",
    async (releaseVersion) => {
      mountCalibration();
      renderWarning(releaseVersion);

      expect(
        await screen.findByText(
          `iot.calibration.recalibration.afterFlash:par:errors.firmwareRange.between:${releaseVersion}`,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/afterFlash:led/)).not.toBeInTheDocument();
    },
  );

  it.each(["v1.3.0", "v1.4.0", "v1.5.0"])("leaves out a calibration made for %s", async (tag) => {
    mountCalibration();
    renderWarning(tag);

    expect(await screen.findByText(/afterFlash:spec/)).toBeInTheDocument();
    expect(screen.queryByText(/afterFlash:par/)).not.toBeInTheDocument();
  });

  it("warns about an approval still to be written, whatever the unit holds", async () => {
    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({
        blocks: {
          par: createActiveCalibrationBlock({
            firmwareRange: createProvenFirmwareRange({ maxFirmwareVersion: "1.5.0" }),
            onDevice: {
              calibrationId: crypto.randomUUID(),
              firmwareRange: createProvenFirmwareRange(),
            },
          }),
        },
      }),
    });
    renderWarning("v1.6.0");

    expect(await screen.findByText(/afterFlash:par:errors\.firmwareRange\.upTo/)).toBeVisible();
  });

  it("says nothing for a device that was never calibrated", async () => {
    const calibration = server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    const { container } = renderWarning("v1.6.0");

    await waitFor(() => {
      expect(calibration.called).toBe(true);
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("says so when the calibration could not be read, rather than nothing", async () => {
    server.mount(contract.iot.getActiveDeviceCalibration, { status: 500 });
    renderWarning("v1.6.0");

    expect(
      await screen.findByText("iot.calibration.recalibration.afterFlashUnknown"),
    ).toBeInTheDocument();
  });
});
