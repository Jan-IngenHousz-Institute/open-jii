"use client";

import { PencilLine } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { cn } from "@repo/ui/lib/utils";

interface CalibrationDraftBadgeProps {
  isDraft: boolean;
  className?: string;
}

/** Released is the state runs rely on, so only a draft is marked. */
export function CalibrationDraftBadge({ isDraft, className }: CalibrationDraftBadgeProps) {
  const { t } = useTranslation("iot");

  if (!isDraft) return null;

  return (
    <Badge variant="outline" className={cn("gap-1 font-normal", className)}>
      <PencilLine className="h-3 w-3" aria-hidden />
      {t("iot.calibration.detail.draftBadge")}
    </Badge>
  );
}
