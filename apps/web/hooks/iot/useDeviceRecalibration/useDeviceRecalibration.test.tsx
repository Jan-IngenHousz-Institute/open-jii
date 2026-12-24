import { useApproveCalibrationRun } from "@/hooks/iot/useApproveCalibrationRun/useApproveCalibrationRun";
import { useReportDeviceCalibrationWrite } from "@/hooks/iot/useReportDeviceCalibrationWrite/useReportDeviceCalibrationWrite";
import {
  createActiveCalibrationBlock,
  createActiveDeviceCalibration,
  createDeviceCalibration,
  createFlashAction,
  createProvenFirmwareRange,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { useIsFetching } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type { ActiveDeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { DeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import { useDeviceRecalibration } from "./useDeviceRecalibration";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const EARLIER_DAY = "2026-12-01T10:00:00.000Z";
const LATER_DAY = "2026-12-02T10:00:00.000Z";
const TO_1_5 = createProvenFirmwareRange({
  minFirmwareVersion: "1.3.0",
  maxFirmwareVersion: "1.5.0",
});
const FROM_1_6 = createProvenFirmwareRange({ minFirmwareVersion: "1.6.0" });

function flashed(version: string, finishedAt: string) {
  return createFlashAction({ written: { tag: `v${version}`, version }, finishedAt });
}

function failedFlash(version: string, failure: DeviceActionFailure) {
  return createFlashAction({
    written: { tag: `v${version}`, version },
    finishedAt: LATER_DAY,
    outcome: "failed",
    failure,
  });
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

async function recalibrationOf(
  device: Parameters<typeof mountDevice>[0],
  deviceType: IotDevice["deviceType"] = "ambyte",
) {
  const reads = mountDevice(device);
  const { result } = renderHook(() => useDeviceRecalibration(DEVICE_ID, deviceType));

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

    expect(recalibration).toMatchObject({ firmware: "1.5.0", blocks: [] });
  });

  // The number alone would keep the higher report, and hide a flash back until the next one.
  it("sees a flash to an older release leave the range below", async () => {
    const { recalibration } = await recalibrationOf({
      flashes: [flashed("1.2.0", LATER_DAY)],
      reported: [{ version: "1.5.0", lastSeen: EARLIER_DAY }],
    });

    expect(recalibration).toMatchObject({ firmware: "1.2.0", blocks: [{ name: "par" }] });
  });

  it.each<[string, DeviceActionFailure]>([
    ["write", { step: "write", code: "FLASH_WRITE_FAILED", values: {} }],
    ["verify", { step: "verify", code: "FLASH_VERIFY_MISMATCH", values: { file: "app.bin" } }],
    ["record", { step: "record", code: "RECORD_REFUSED", values: {} }],
  ])(
    "takes no version from a flash that stopped at %s, or has no result",
    async (_step, failure) => {
      const { recalibration } = await recalibrationOf({
        flashes: [
          createFlashAction({ outcome: "started", finishedAt: null }),
          failedFlash("1.6.0", failure),
          flashed("1.4.0", EARLIER_DAY),
        ],
      });

      expect(recalibration).toMatchObject({ firmware: "1.4.0", blocks: [] });
    },
  );

  // The images were read back before either step, so the release is on the unit.
  it.each<[string, DeviceActionFailure]>([
    ["never came back", { step: "restart", code: "RESTART_TIMEOUT", values: { seconds: 180 } }],
    [
      "named another device",
      {
        step: "check_identity",
        code: "THING_NAME_MISMATCH",
        values: { expected: "ambyte-1.4.0", reported: "ambyte-1.5.0" },
      },
    ],
  ])(
    "takes the release from a flash whose unit %s after it was written",
    async (_case, failure) => {
      const { recalibration } = await recalibrationOf({
        flashes: [failedFlash("1.6.0", failure), flashed("1.4.0", EARLIER_DAY)],
      });

      expect(recalibration).toMatchObject({ firmware: "1.6.0", blocks: [{ name: "par" }] });
    },
  );

  it("takes the version the unit came back on over the one that was written", async () => {
    const { recalibration } = await recalibrationOf({
      flashes: [
        failedFlash("1.4.0", {
          step: "restart",
          code: "RESTART_VERSION_MISMATCH",
          values: { expected: "1.4.0", reported: "1.7.0" },
        }),
      ],
    });

    expect(recalibration).toMatchObject({ firmware: "1.7.0", blocks: [{ name: "par" }] });
  });

  it("holds no flash from before the run against the calibration it gave", async () => {
    const { recalibration } = await recalibrationOf({
      calibration: {
        blocks: {
          par: createActiveCalibrationBlock({
            firmwareRange: { ...FROM_1_6, provenAt: LATER_DAY },
          }),
        },
      },
      flashes: [flashed("1.5.0", EARLIER_DAY)],
    });

    expect(recalibration).toMatchObject({ firmware: "1.5.0", blocks: [] });
  });

  it.each(["minipar", "ambit", "multispeq"] as const)(
    "asks for no report of a %s, which never publishes under its own name",
    async (deviceType) => {
      const { recalibration, reads } = await recalibrationOf(
        { flashes: [flashed("1.6.0", LATER_DAY)] },
        deviceType,
      );

      expect(recalibration).toMatchObject({ firmware: "1.6.0", blocks: [{ name: "par" }] });
      expect(reads.reports.called).toBe(false);
    },
  );

  it("goes by what the unit named at the bench when that is newest", async () => {
    const { recalibration } = await recalibrationOf({
      calibration: { benchFirmware: { version: "1.5.0", reportedAt: LATER_DAY } },
      reported: [{ version: "1.2.0", lastSeen: EARLIER_DAY }],
    });

    expect(recalibration).toMatchObject({ firmware: "1.5.0", blocks: [] });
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

    expect(recalibration).toMatchObject({ blocks: [] });
  });

  it("asks once for the flashes and once for the reports, however many blocks there are", async () => {
    const block = () => createActiveCalibrationBlock({ firmwareRange: TO_1_5 });
    const { reads, recalibration } = await recalibrationOf({
      calibration: { blocks: { par: block(), spec: block(), led: block() } },
      flashes: [flashed("1.6.0", LATER_DAY)],
    });

    expect(recalibration).toMatchObject({
      blocks: [{ name: "par" }, { name: "spec" }, { name: "led" }],
    });
    expect(reads.calibration.callCount).toBe(1);
    expect(reads.flashes.callCount).toBe(1);
    expect(reads.reports.callCount).toBe(1);
  });

  it.each([
    ["the calibration", contract.iot.getActiveDeviceCalibration],
    ["the flashes", contract.iot.listDeviceActions],
    ["the reports", contract.iot.getDeviceFirmwareHistory],
  ])("says that nothing could be checked when %s cannot be read", async (_read, route) => {
    mountDevice({
      flashes: [flashed("1.4.0", LATER_DAY)],
      reported: [{ version: "1.4.0", lastSeen: LATER_DAY }],
    });
    server.mount(route, { status: 500 });

    const { result } = renderHook(() => useDeviceRecalibration(DEVICE_ID, "ambyte"));

    await waitFor(() => {
      expect(result.current).toEqual({ kind: "unread" });
    });
  });

  it("lets the flash mark a calibration when the reports cannot be read", async () => {
    mountDevice({ flashes: [flashed("1.6.0", LATER_DAY)] });
    server.mount(contract.iot.getDeviceFirmwareHistory, { status: 500 });

    const { result } = renderHook(() => useDeviceRecalibration(DEVICE_ID, "ambyte"));

    await waitFor(() => {
      expect(result.current).toMatchObject({ firmware: "1.6.0", blocks: [{ name: "par" }] });
    });
  });

  it("says nothing while the reports are still being read", async () => {
    const { flashes } = mountDevice({ flashes: [flashed("1.6.0", LATER_DAY)] });
    server.mount(contract.iot.getDeviceFirmwareHistory, { delay: "infinite" });

    const { result } = renderHook(() => useDeviceRecalibration(DEVICE_ID, "ambyte"));

    await waitFor(() => {
      expect(flashes.called).toBe(true);
    });
    expect(result.current).toBeNull();
  });

  it("says nothing for a device that never named a firmware and was never flashed", async () => {
    const { flashes, reports } = mountDevice({});

    const { result } = renderHook(() => ({
      recalibration: useDeviceRecalibration(DEVICE_ID, "ambyte"),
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
      recalibration: useDeviceRecalibration(DEVICE_ID, "ambyte"),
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

  it("stays marked through an approval, and clears with the write that verifies", async () => {
    const newer = crypto.randomUUID();
    const lastVerified = { calibrationId: crypto.randomUUID(), firmwareRange: TO_1_5 };
    const block = (onDevice: typeof lastVerified) =>
      createActiveCalibrationBlock({ calibrationId: newer, firmwareRange: FROM_1_6, onDevice });

    mountDevice({ flashes: [flashed("1.6.0", LATER_DAY)] });
    server.mount(contract.iot.approveCalibrationRun, { body: createDeviceCalibration() });
    server.mount(contract.iot.reportDeviceCalibrationWrite, { body: createDeviceCalibration() });

    const { result } = renderHook(() => ({
      recalibration: useDeviceRecalibration(DEVICE_ID, "ambyte"),
      approve: useApproveCalibrationRun(),
      reportWrite: useReportDeviceCalibrationWrite(),
    }));
    await waitFor(() => {
      expect(result.current.recalibration).toMatchObject({
        blocks: [{ name: "par", isLastVerified: false }],
      });
    });

    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({ blocks: { par: block(lastVerified) } }),
    });
    result.current.approve.mutate({ runId: crypto.randomUUID() });
    await waitFor(() => {
      expect(result.current.recalibration).toMatchObject({
        blocks: [{ name: "par", isLastVerified: true, isWriteEnough: true }],
      });
    });

    server.mount(contract.iot.getActiveDeviceCalibration, {
      body: createActiveDeviceCalibration({
        blocks: { par: block({ calibrationId: newer, firmwareRange: FROM_1_6 }) },
      }),
    });
    result.current.reportWrite.mutate({
      calibrationId: newer,
      writeId: crypto.randomUUID(),
      writeResults: { par: { verified: true } },
      exchanges: {},
    });
    await waitFor(() => {
      expect(result.current.recalibration).toMatchObject({ firmware: "1.6.0", blocks: [] });
    });
  });
});
