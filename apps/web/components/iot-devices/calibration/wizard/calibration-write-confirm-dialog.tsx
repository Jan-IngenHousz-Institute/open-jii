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

interface CalibrationWriteConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deviceName: string;
  /** The serial the device is registered as, which the operator checks the unit against. */
  serial: string;
  /** The family's name when its unit reports no serial, so the platform could not check it. */
  uncheckedFamily?: string;
  onConfirm: () => void;
}

/** A write goes to whatever is on the port, so the operator names the unit back before it does. */
export function CalibrationWriteConfirmDialog({
  open,
  onOpenChange,
  deviceName,
  serial,
  uncheckedFamily,
  onConfirm,
}: CalibrationWriteConfirmDialogProps) {
  const { t } = useTranslation("iot");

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
          {uncheckedFamily !== undefined && (
            <p className="text-status-stale-foreground text-sm font-medium">
              {t("iot.calibration.write.confirm.unchecked", { family: uncheckedFamily })}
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
