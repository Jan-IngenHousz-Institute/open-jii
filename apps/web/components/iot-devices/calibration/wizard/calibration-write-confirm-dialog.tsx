"use client";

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

/** Why the platform could not hold the unit on the port against the serial. */
export type UncheckedReason = { reason: "unreadable"; family: string } | { reason: "unanswered" };

interface CalibrationWriteConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deviceName: string;
  /** The serial the device is registered as, which the operator checks the unit against. */
  serial: string;
  unchecked?: UncheckedReason;
  onConfirm: () => void;
}

/** A write goes to whatever is on the port, so the operator names the unit back before it does. */
export function CalibrationWriteConfirmDialog({
  open,
  onOpenChange,
  deviceName,
  serial,
  unchecked,
  onConfirm,
}: CalibrationWriteConfirmDialogProps) {
  const { t } = useTranslation("iot");

  function describeUnchecked(why: UncheckedReason) {
    return why.reason === "unreadable"
      ? t("iot.calibration.write.confirm.unchecked", { family: why.family })
      : t("iot.calibration.write.confirm.unanswered");
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("iot.calibration.write.confirm.title", { name: deviceName })}
          </AlertDialogTitle>
          <p className="font-mono text-sm">
            {t("iot.calibration.write.confirm.serial", { serial })}
          </p>
          <AlertDialogDescription>{t("iot.calibration.write.confirm.body")}</AlertDialogDescription>
          {unchecked !== undefined && (
            <p className="text-status-stale-foreground text-sm font-medium">
              {describeUnchecked(unchecked)}
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("iot.calibration.cta.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {t("iot.calibration.write.confirm.action")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
