import React from "react";
import { useTranslation } from "~/shared/i18n";
import { Tag } from "~/shared/ui/Tag";
import type { TagVariant } from "~/shared/ui/Tag";

import type { CalibrationRunStatus } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

const STATUS_TAG: Record<CalibrationRunStatus, TagVariant> = {
  running: "queued",
  computed: "default",
  compute_failed: "failed",
  error: "failed",
  approved: "synced",
  rejected: "failed",
};

interface CalibrationRunStatusTagProps {
  status: CalibrationRunStatus;
}

export function CalibrationRunStatusTag({ status }: CalibrationRunStatusTagProps) {
  const { t } = useTranslation("calibration");

  return <Tag variant={STATUS_TAG[status]}>{t(`history.status.${status}`)}</Tag>;
}
