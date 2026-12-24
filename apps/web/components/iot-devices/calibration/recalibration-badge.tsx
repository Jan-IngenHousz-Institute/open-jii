"use client";

import { StatusBadge } from "@/components/shared/status-badge";
import { AlertTriangle } from "lucide-react";

import { useTranslation } from "@repo/i18n";

export function RecalibrationBadge() {
  const { t } = useTranslation("iot");

  return (
    <StatusBadge tone="stale">
      <AlertTriangle className="mr-1 size-3" aria-hidden />
      {t("iot.calibration.recalibration.needed")}
    </StatusBadge>
  );
}
