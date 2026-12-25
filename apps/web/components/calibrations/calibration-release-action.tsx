"use client";

import { useAutosaveStatus } from "@/components/shared/autosave/autosave-status-context";
import { useReleaseCalibrationDefinition } from "@/hooks/iot/useReleaseCalibrationDefinition/useReleaseCalibrationDefinition";
import { useLocale } from "@/hooks/useLocale";
import { Lock } from "lucide-react";
import { useState } from "react";
import { describeApiError } from "~/util/apiError";

import type { CalibrationDefinitionDetail } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationReleaseDialog } from "./calibration-release-dialog";

interface CalibrationReleaseActionProps {
  definition: CalibrationDefinitionDetail;
}

/** Freezes the draft for runs. Not Publish, which only changes who can see it. */
export function CalibrationReleaseAction({ definition }: CalibrationReleaseActionProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const [isConfirming, setIsConfirming] = useState(false);
  const autosave = useAutosaveStatus();
  // Releasing freezes what is saved, so an edit that has not saved would be lost for good.
  const hasUnsavedEdit = autosave?.hasUnsavedChanges ?? false;
  const isSaving = autosave?.status === "saving";

  const { mutate: release, isPending } = useReleaseCalibrationDefinition();

  function handleSuccess() {
    setIsConfirming(false);
    toast({ title: t("iot.calibration.detail.releaseSuccess") });
  }

  function handleError(error: unknown) {
    setIsConfirming(false);
    toast({
      title: t("iot.calibration.detail.releaseError"),
      description: describeApiError(error, t, locale).text,
      variant: "destructive",
    });
  }

  function handleConfirm() {
    release({ definitionId: definition.id }, { onSuccess: handleSuccess, onError: handleError });
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={hasUnsavedEdit || isSaving}
        onClick={() => setIsConfirming(true)}
      >
        <Lock className="mr-2 h-4 w-4" />
        {t("iot.calibration.detail.release")}
      </Button>
      <CalibrationReleaseDialog
        open={isConfirming}
        onOpenChange={setIsConfirming}
        testRunCount={definition.testRunCount}
        hasTestRuns={definition.hasTestRuns}
        isPending={isPending}
        onConfirm={handleConfirm}
      />
    </>
  );
}
