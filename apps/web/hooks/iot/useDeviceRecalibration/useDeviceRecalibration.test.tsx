import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createFlashAction,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { useIsFetching } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  ActiveDeviceCalibration,
  FirmwareRange,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { useDeviceRecalibration } from "./useDeviceRecalibration";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const EARLIER_DAY = "2026-12-01T10:00:00.000Z";
const LATER_DAY = "2026-12-02T10:00:00.000Z";
const TO_1_5: FirmwareRange = { minFirmwareVersion: "1.3.0", maxFirmwareVersion: "1.5.0" };

function flashed(version: string, finishedAt: string) {
  return createFlashAction({ written: { tag: `v${version}`, version }, finishedAt });
}

function mountDevice({
  calibration = {},
  flashes = [],
  reported = [],
}: {
  calibration?: Partial<ActiveDeviceCalibration> | null;
  flashes?: ReturnType<typeof createFlashAction>[];
  reported?: { version: string; lastSeen: string }[];
}) {
  return {
    calibration: server.mount(contract.iot.getActiveDeviceCalibration, {
      body:
        calibration === null
          ? null
          : createActiveDeviceCalibration({
              deviceId: DEVICE_ID,
              blocks: { par: createActiveCalibrationBlock({ firmwareRange: TO_1_5 }) },
              ...calibration,
            }),
    }),
    flashes: server.mount(contract.iot.listDeviceActions, {
      body: { items: flashes, page: 1, pageSize: 20, totalPages: 1, totalCount: flashes.length },
    }),
    reports: server.mount(contract.iot.getDeviceFirmwareHistory, {
      body: {
        versions: reported.map(({ version, lastSeen }) => ({
          version,
          firstSeen: lastSeen,
          lastSeen,
          count: 1,
        })),
      },
    }),
  };
}

async function recalibrationOf(device: Parameters<typeof mountDevice>[0]) {
  const reads = mountDevice(device);
  const { result } = renderHook(() => useDeviceRecalibration(DEVICE_ID));

  await waitFor(() => {
    expect(result.current).not.toBeNull();
  });
  return { recalibration: result.current, reads };
}

describe("useDeviceRecalibration", () => {
  it("goes by a flash newer than the last report", async () => {
    const { recalibration } = await recalibrationOf({
      flashes: [flashed("1.6.0", LATER_DAY)],
      reported: [{ version: "1.5.0", lastSeen: EARLIER_DAY }],
    });

    expect(recalibration).toMatchObject({ firmware: "1.6.0", blocks: [{ name: "par" }] });
  });

  it("goes by a report newer than the last flash", async () => {
    const { recalibration } = await recalibrationOf({
      flashes: [flashed("1.6.0", EARLIER_DAY)],
      reported: [{ version: "1.5.0", lastSeen: LATER_DAY }],
    });

    expect(recalibration).toEqual({ firmware: "1.5.0", blocks: [] });
  });

  // The number alone would keep the higher report, and hide a flash back until the next one.
  it("sees a flash to an older release leave the range below", async () => {
    const { recalibration } = await recalibrationOf({
      flashes: [flashed("1.2.0", LATER_DAY)],
      reported: [{ version: "1.5.0", lastSeen: EARLIER_DAY }],
    });

    expect(recalibration).toMatchObject({ firmware: "1.2.0", blocks: [{ name: "par" }] });
  });

  it("takes no version from a flash that failed or never finished", async () => {
    const { recalibration } = await recalibrationOf({
      flashes: [
        createFlashAction({ outcome: "started", finishedAt: null }),
        { ...flashed("1.6.0", LATER_DAY), outcome: "failed" },
        flashed("1.4.0", EARLIER_DAY),
      ],
    });

    expect(recalibration).toEqual({ firmware: "1.4.0", blocks: [] });
  });

  it("goes by what the unit named at the bench when that is newest", async () => {
    const { recalibration } = await recalibrationOf({
      calibration: { benchFirmware: { version: "1.5.0", reportedAt: LATER_DAY } },
      reported: [{ version: "1.2.0", lastSeen: EARLIER_DAY }],
    });

    expect(recalibration).toEqual({ firmware: "1.5.0", blocks: [] });
  });

  it("reads a version the device reports with a leading v", async () => {
    const { recalibration } = await recalibrationOf({
      reported: [{ version: "v1.6.0", lastSeen: LATER_DAY }],
    });

    expect(recalibration).toMatchObject({ firmware: "1.6.0", blocks: [{ name: "par" }] });
  });

  it("marks nothing for a build that names no version number", async () => {
    const { recalibration } = await recalibrationOf({
      reported: [{ version: "g2a76435-dirty", lastSeen: LATER_DAY }],
    });

    expect(recalibration?.blocks).toEqual([]);
  });

  it("asks once for the flashes and once for the reports, however many blocks there are", async () => {
    const block = () => createActiveCalibrationBlock({ firmwareRange: TO_1_5 });
    const { reads, recalibration } = await recalibrationOf({
      calibration: { blocks: { par: block(), spec: block(), led: block() } },
      flashes: [flashed("1.6.0", LATER_DAY)],
    });

    expect(recalibration?.blocks).toHaveLength(3);
    expect(reads.calibration.callCount).toBe(1);
    expect(reads.flashes.callCount).toBe(1);
    expect(reads.reports.callCount).toBe(1);
  });

  it("lets the flash answer when the reports cannot be read", async () => {
    mountDevice({ flashes: [flashed("1.6.0", LATER_DAY)] });
    server.mount(contract.iot.getDeviceFirmwareHistory, { status: 500 });

    const { result } = renderHook(() => useDeviceRecalibration(DEVICE_ID));

    await waitFor(() => {
      expect(result.current).toMatchObject({ firmware: "1.6.0", blocks: [{ name: "par" }] });
    });
  });

  it("says nothing while the reports are still being read", async () => {
    const { flashes } = mountDevice({ flashes: [flashed("1.6.0", LATER_DAY)] });
    server.mount(contract.iot.getDeviceFirmwareHistory, { delay: "infinite" });

    const { result } = renderHook(() => useDeviceRecalibration(DEVICE_ID));

    await waitFor(() => {
      expect(flashes.called).toBe(true);
    });
    expect(result.current).toBeNull();
  });

  it("says nothing for a device that never named a firmware and was never flashed", async () => {
    const { flashes, reports } = mountDevice({});

    const { result } = renderHook(() => ({
      recalibration: useDeviceRecalibration(DEVICE_ID),
      reading: useIsFetching(),
    }));

    await waitFor(() => {
      expect(flashes.called && reports.called).toBe(true);
      expect(result.current.reading).toBe(0);
    });
    expect(result.current.recalibration).toBeNull();
  });

  it("asks for no flash and no report on a device that was never calibrated", async () => {
    const { calibration, flashes, reports } = mountDevice({ calibration: null });

    const { result } = renderHook(() => ({
      recalibration: useDeviceRecalibration(DEVICE_ID),
      reading: useIsFetching(),
    }));

    await waitFor(() => {
      expect(calibration.called).toBe(true);
      expect(result.current.reading).toBe(0);
    });
    expect(result.current.recalibration).toBeNull();
    expect(flashes.called).toBe(false);
    expect(reports.called).toBe(false);
  });
});
