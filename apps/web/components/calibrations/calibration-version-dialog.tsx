"use client";

import { useCalibrationDefinitionVersion } from "@/hooks/iot/useCalibrationDefinitionVersion/useCalibrationDefinitionVersion";

import type {
  CalibrationDefinitionVersionSummary,
  CalibrationFamily,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Skeleton } from "@repo/ui/components/skeleton";

import { CalibrationVersionStages } from "./calibration-version-stages";

interface CalibrationVersionDialogProps {
  definitionId: string;
  family: CalibrationFamily;
  /** The version to show; null keeps the dialog closed. */
  summary: CalibrationDefinitionVersionSummary | null;
  onOpenChange: (open: boolean) => void;
}

/** An earlier version over the page, so the draft it is compared with stays where it was. */
export function CalibrationVersionDialog({
  definitionId,
  family,
  summary,
  onOpenChange,
}: CalibrationVersionDialogProps) {
  const { t } = useTranslation("iot");
  const {
    data: version,
    isLoading,
    isError,
  } = useCalibrationDefinitionVersion(definitionId, summary?.version ?? null);

  function renderBody() {
    if (isLoading) {
      return <Skeleton className="h-64 w-full" />;
    }
    if (isError || version === undefined) {
      return <EmptyState variant="error" description={t("iot.calibration.loadError")} />;
    }
    return <CalibrationVersionStages version={version} family={family} />;
  }

  return (
    <Dialog open={summary !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t("iot.calibration.versions.dialogTitle", { version: summary?.version })}
          </DialogTitle>
          <DialogDescription>{t("iot.calibration.versions.readOnly")}</DialogDescription>
        </DialogHeader>
        {renderBody()}
      </DialogContent>
    </Dialog>
  );
}
