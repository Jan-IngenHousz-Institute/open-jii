import { familyHoldsCredentials } from "@/components/iot-devices/device-next-action";
import { resolveMonitoringPreset } from "@/components/iot-devices/monitoring/monitoring-range";
import { useActiveDeviceCalibration } from "@/hooks/iot/useActiveDeviceCalibration/useActiveDeviceCalibration";
import { isStepAfterVerify } from "@/hooks/iot/useBenchFlash/bench-flash";
import { useDeviceActions } from "@/hooks/iot/useDeviceActions/useDeviceActions";
import { useDeviceFirmwareHistory } from "@/hooks/iot/useDeviceFirmwareHistory/useDeviceFirmwareHistory";
import { bareFirmwareVersion, latestSeenFirmware } from "@/util/firmware-family";
import type { FirmwareSighting } from "@/util/firmware-family";
import { useMemo } from "react";

import { outdatedCalibrationBlocks } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  ActiveDeviceCalibration,
  OutdatedCalibrationBlock,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  DeviceAction,
  DeviceActionFailure,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { zRestartVersionMismatchDetails } from "@repo/api/shared/errors";

// The Firmware tab's window, so both tabs judge the device by the same reports.
const FIRMWARE_LOOKBACK = "last30d" as const;

/** `unread` is a check that marks nothing only because something it needs could not be read. */
export type DeviceRecalibration =
  | { kind: "judged"; firmware: string; blocks: OutdatedCalibrationBlock[] }
  | { kind: "unread" };

/** What the unit reported when it came back on another version than the one written. */
function versionAfterFailure({ code, values }: DeviceActionFailure): string | undefined {
  return code === "RESTART_VERSION_MISMATCH"
    ? zRestartVersionMismatchDetails.safeParse(values).data?.reported
    : undefined;
}

/** A flash that failed after its images verified put the release on; an earlier failure may not have. */
function flashedFirmware(action: DeviceAction): FirmwareSighting[] {
  if (action.kind !== "flash" || action.finishedAt === null) {
    return [];
  }
  const { written, outcome, failure, finishedAt: at } = action;

  if (failure !== null && isStepAfterVerify(failure.step)) {
    return [{ version: versionAfterFailure(failure) ?? written.version, at }];
  }
  return outcome === "succeeded" ? [{ version: written.version, at }] : [];
}

function judge(
  calibration: ActiveDeviceCalibration,
  sightings: FirmwareSighting[],
): DeviceRecalibration | null {
  const seen = latestSeenFirmware(sightings);
  if (seen === null) {
    return null;
  }
  const firmware = bareFirmwareVersion(seen.version);
  return {
    kind: "judged",
    firmware,
    blocks: outdatedCalibrationBlocks(calibration, firmware, seen.at),
  };
}

/**
 * Which calibrations on the device were made for other firmware than it runs, or null while it
 * is being read and when nothing says what the device runs. The firmware is the newest of the
 * last flash that put a release on, the last version the device reported and the one it named at
 * the bench. Only a device that connects by itself reports under its own name.
 */
export function useDeviceRecalibration(
  deviceId: string,
  deviceType: IotDevice["deviceType"] | undefined,
  options?: { enabled?: boolean },
): DeviceRecalibration | null {
  const active = useActiveDeviceCalibration(deviceId, options);
  const calibration = active.data ?? null;
  const isCalibrated = calibration !== null;
  const reportsByItself = deviceType !== undefined && familyHoldsCredentials(deviceType);

  const range = useMemo(() => resolveMonitoringPreset(FIRMWARE_LOOKBACK), []);
  const flashes = useDeviceActions(deviceId, "flash", 1, { enabled: isCalibrated });
  const reports = useDeviceFirmwareHistory(deviceId, range, {
    enabled: isCalibrated && reportsByItself,
  });

  if (active.isLoading || flashes.isLoading || reports.isLoading) {
    return null;
  }

  const flashed = (flashes.data?.items ?? []).flatMap(flashedFirmware);
  const reported = (reports.data?.versions ?? []).flatMap(({ version, lastSeen }) =>
    version === null ? [] : [{ version, at: lastSeen }],
  );
  const benchFirmware = calibration?.benchFirmware ?? null;
  const atBench =
    benchFirmware === null
      ? []
      : [{ version: benchFirmware.version, at: benchFirmware.reportedAt }];

  const judged =
    calibration === null ? null : judge(calibration, [...flashed, ...reported, ...atBench]);

  const isMarked = judged?.kind === "judged" && judged.blocks.length > 0;
  const hasFailedRead = active.isError || flashes.isError || reports.isError;
  return hasFailedRead && !isMarked ? { kind: "unread" } : judged;
}
