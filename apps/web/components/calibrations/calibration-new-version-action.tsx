"use client";

import { useCreateCalibrationDraft } from "@/hooks/iot/useCreateCalibrationDraft/useCreateCalibrationDraft";
import { FilePlus2 } from "lucide-react";

import type {
  CalibrationDefinition,
  CalibrationDefinitionDetail,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/hooks/use-toast";

interface CalibrationNewVersionActionProps {
  definition: CalibrationDefinitionDetail;
}

/** Opens the next version as a draft in place; devices keep running the released versions meanwhile. */
export function CalibrationNewVersionAction({ definition }: CalibrationNewVersionActionProps) {
  const { t } = useTranslation("iot");
  const { mutate: openDraft, isPending } = useCreateCalibrationDraft();

  function handleSuccess(draft: CalibrationDefinition) {
    toast({ title: t("iot.calibration.detail.newVersionSuccess", { version: draft.version }) });
  }

  function handleClick() {
    openDraft({ definitionId: definition.id }, { onSuccess: handleSuccess });
  }

  return (
    <Button variant="outline" size="sm" disabled={isPending} onClick={handleClick}>
      <FilePlus2 className="mr-2 h-4 w-4" />
      {t("iot.calibration.detail.newVersion")}
    </Button>
  );
}
