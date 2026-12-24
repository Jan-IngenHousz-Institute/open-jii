"use client";

import { SlidersHorizontal } from "lucide-react";

import type { OutdatedCalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface RecalibrationActionsProps {
  blocks: OutdatedCalibrationBlock[];
  /** Absent when the caller may not calibrate the device. */
  onCalibrate?: () => void;
  /** Absent when the caller may not write to the device. */
  onOpenRun?: (runId: string) => void;
}

/** A calibration already approved for the firmware only has to be written; the rest is a new run. */
export function RecalibrationActions({
  blocks,
  onCalibrate,
  onOpenRun,
}: RecalibrationActionsProps) {
  const { t } = useTranslation("iot");

  const waiting = blocks.find((block) => block.isWriteEnough);
  const needsRun = blocks.some((block) => !block.isWriteEnough);

  function handleOpenRun() {
    if (waiting !== undefined) {
      onOpenRun?.(waiting.runId);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      {waiting !== undefined && onOpenRun !== undefined && (
        <Button type="button" variant="outline" size="sm" onClick={handleOpenRun}>
          {t("iot.calibration.recalibration.openRun")}
        </Button>
      )}
      {needsRun && onCalibrate !== undefined && (
        <Button type="button" variant="outline" size="sm" onClick={onCalibrate}>
          <SlidersHorizontal className="mr-2 size-4" aria-hidden />
          {t("iot.calibration.recalibration.recalibrate")}
        </Button>
      )}
    </div>
  );
}
