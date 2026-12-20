"use client";

import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { StatusBadge } from "@/components/shared/status-badge";
import { BookmarkCheck } from "lucide-react";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";

interface DeviceBenchReferenceBadgeProps {
  benchReferenceAt: IotDevice["benchReferenceAt"];
}

/** Shows while the device is marked as a unit the lab calibrates others against. */
export function DeviceBenchReferenceBadge({ benchReferenceAt }: DeviceBenchReferenceBadgeProps) {
  const { t } = useTranslation("iot");
  const isCalibrationEnabled = useIsCalibrationEnabled();

  if (!isCalibrationEnabled || benchReferenceAt === null) {
    return null;
  }

  return (
    <StatusBadge tone="featured">
      <BookmarkCheck className="h-3 w-3" />
      {t("iot.devices.benchReference.label")}
    </StatusBadge>
  );
}
