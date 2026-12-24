"use client";

import { firmwareRangeInWords } from "@/util/apiError";

import type { OutdatedCalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";

interface RecalibrationReasonProps {
  block: OutdatedCalibrationBlock;
  firmware: string;
}

/** The firmware on the device beside the firmware the calibration on it was made for. */
export function RecalibrationReason({ block, firmware }: RecalibrationReasonProps) {
  const { t } = useTranslation("iot");
  const values = { firmware, range: firmwareRangeInWords(block.madeFor, t) };

  return (
    <p className="text-sm">
      {block.isEarlierOnDevice
        ? t("iot.calibration.recalibration.reasonEarlier", values)
        : t("iot.calibration.recalibration.reason", values)}
    </p>
  );
}
