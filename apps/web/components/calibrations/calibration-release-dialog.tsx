"use client";

import { Loader2 } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog";

interface CalibrationReleaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Null for an editor who may not manage the calibration, who is told only whether there are any. */
  testRunCount: number | null;
  hasTestRuns: boolean;
  isPending: boolean;
  onConfirm: () => void;
}

export function CalibrationReleaseDialog({
  open,
  onOpenChange,
  testRunCount,
  hasTestRuns,
  isPending,
  onConfirm,
}: CalibrationReleaseDialogProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const isUncounted = testRunCount === null && hasTestRuns;

  function handleOpenChange(next: boolean) {
    if (!isPending) {
      onOpenChange(next);
    }
  }

  // The action would close the dialog on click; it stays open on its spinner until the
  // release lands or fails and says why.
  function handleConfirm(event: React.MouseEvent) {
    event.preventDefault();
    onConfirm();
  }

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("iot.calibration.detail.releaseTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {isUncounted
              ? t("iot.calibration.detail.releaseHintUncounted")
              : t("iot.calibration.detail.releaseHint", { count: testRunCount ?? 0 })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>{tCommon("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={handleConfirm} disabled={isPending}>
            {isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              t("iot.calibration.detail.release")
            )}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
