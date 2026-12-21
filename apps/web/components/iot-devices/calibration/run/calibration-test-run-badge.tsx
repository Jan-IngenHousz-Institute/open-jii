"use client";

import { FlaskConical } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { cn } from "@repo/ui/lib/utils";

/** A run of a draft: it has no version of its own, so this stands where the version would. */
export function CalibrationTestRunBadge({ className }: { className?: string }) {
  const { t } = useTranslation("iot");

  return (
    <Badge variant="outline" className={cn("gap-1 font-normal", className)}>
      <FlaskConical className="h-3 w-3" aria-hidden />
      {t("iot.calibration.runs.testRun")}
    </Badge>
  );
}
