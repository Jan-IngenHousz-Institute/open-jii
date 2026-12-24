"use client";

import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { useActiveDeviceCalibration } from "@/hooks/iot/useActiveDeviceCalibration/useActiveDeviceCalibration";
import { firmwareRangeInWords } from "@/util/apiError";
import { bareFirmwareVersion } from "@/util/firmware-family";
import { AlertTriangle } from "lucide-react";

import { outdatedCalibrationBlocks } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { OutdatedCalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";

interface FirmwareFlashRangeWarningProps {
  deviceId: string;
  releaseVersion: string;
}

/** Says before a flash which of the device's calibrations the picked release would leave behind. */
export function FirmwareFlashRangeWarning({
  deviceId,
  releaseVersion,
}: FirmwareFlashRangeWarningProps) {
  const { t } = useTranslation("iot");
  const isCalibrationEnabled = useIsCalibrationEnabled();
  const { data: calibration, isError } = useActiveDeviceCalibration(deviceId, {
    enabled: isCalibrationEnabled,
  });

  function renderWarning(text: string, key?: string) {
    return (
      <p key={key} className="flex items-start gap-2 text-sm">
        <AlertTriangle
          className="text-status-stale-foreground mt-0.5 size-4 shrink-0"
          aria-hidden
        />
        {text}
      </p>
    );
  }

  function renderBlock({ name, madeFor }: OutdatedCalibrationBlock) {
    return renderWarning(
      t("iot.calibration.recalibration.afterFlash", {
        block: name,
        range: firmwareRangeInWords(madeFor, t),
        version: releaseVersion,
      }),
      name,
    );
  }

  if (calibration === undefined) {
    return isError ? renderWarning(t("iot.calibration.recalibration.afterFlashUnknown")) : null;
  }
  if (calibration === null) {
    return null;
  }

  const blocks = outdatedCalibrationBlocks(calibration, bareFirmwareVersion(releaseVersion));
  return blocks.length > 0 && <div className="space-y-2">{blocks.map(renderBlock)}</div>;
}
