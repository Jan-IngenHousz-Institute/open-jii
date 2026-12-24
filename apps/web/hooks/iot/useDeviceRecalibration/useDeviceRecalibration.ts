import { resolveMonitoringPreset } from "@/components/iot-devices/monitoring/monitoring-range";
import { useActiveDeviceCalibration } from "@/hooks/iot/useActiveDeviceCalibration/useActiveDeviceCalibration";
import { useDeviceActions } from "@/hooks/iot/useDeviceActions/useDeviceActions";
import { useDeviceFirmwareHistory } from "@/hooks/iot/useDeviceFirmwareHistory/useDeviceFirmwareHistory";
import { bareFirmwareVersion, latestSeenFirmware } from "@/util/firmware-family";
import { useMemo } from "react";

import { outdatedCalibrationBlocks } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { OutdatedCalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

// The Firmware tab's window, so both tabs judge the device by the same reports.
const FIRMWARE_LOOKBACK = "last30d" as const;

export interface DeviceRecalibration {
  firmware: string;
  blocks: OutdatedCalibrationBlock[];
}

/**
 * Which calibrations on the device were made for other firmware than it runs, or null while
 * nothing says what it runs. The firmware is the newest of the last flash that succeeded, the
 * last version the device reported and the one it named at the bench. A failed read of the
 * reports leaves the other two to answer.
 */
export function useDeviceRecalibration(
  deviceId: string,
  options?: { enabled?: boolean },
): DeviceRecalibration | null {
  const { data: calibration } = useActiveDeviceCalibration(deviceId, options);
  const isCalibrated = calibration !== undefined && calibration !== null;

  const range = useMemo(() => resolveMonitoringPreset(FIRMWARE_LOOKBACK), []);
  const flashes = useDeviceActions(deviceId, "flash", 1, { enabled: isCalibrated });
  const reports = useDeviceFirmwareHistory(deviceId, range, { enabled: isCalibrated });

  if (!isCalibrated || flashes.isLoading || reports.isLoading) {
    return null;
  }

  const flashed = (flashes.data?.items ?? []).flatMap((action) =>
    action.kind === "flash" && action.outcome === "succeeded" && action.finishedAt !== null
      ? [{ version: action.written.version, at: action.finishedAt }]
      : [],
  );
  const reported = (reports.data?.versions ?? []).flatMap(({ version, lastSeen }) =>
    version === null ? [] : [{ version, at: lastSeen }],
  );
  const { benchFirmware } = calibration;
  const atBench =
    benchFirmware === null
      ? []
      : [{ version: benchFirmware.version, at: benchFirmware.reportedAt }];

  const seen = latestSeenFirmware([...flashed, ...reported, ...atBench]);
  if (seen === null) {
    return null;
  }

  const firmware = bareFirmwareVersion(seen);
  return { firmware, blocks: outdatedCalibrationBlocks(calibration, firmware) };
}
