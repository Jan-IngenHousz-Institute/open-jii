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

/**
 * Why the platform could not hold the unit on the port against the serial: it cannot read the
 * family's serial (named by its label), it asked the unit and the unit did not say, which over
 * INFO its firmware does from a release on, or the device's serial predates the unit's.
 */
export type UncheckedReason =
  | { reason: "unreadable"; family: string }
  | { reason: "unanswered"; namesSerialFirmware: boolean }
  | { reason: "uncomparable" };

interface CalibrationWriteConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deviceName: string;
  /** The serial the device is registered as, which the operator checks the unit against. */
  serial: string;
  unchecked?: UncheckedReason;
  onConfirm: () => void;
}

const UNCHECKED_CLASS = "text-status-stale-foreground text-sm font-medium";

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

  function renderUnchecked(why: UncheckedReason) {
    if (why.reason === "uncomparable") {
      return <p className={UNCHECKED_CLASS}>{t("iot.calibration.write.confirm.uncomparable")}</p>;
    }
    if (why.reason === "unreadable") {
      return (
        <p className={UNCHECKED_CLASS}>
          {t("iot.calibration.write.confirm.unchecked", { family: why.family })}
        </p>
      );
    }
    return (
      <>
        <p className={UNCHECKED_CLASS}>{t("iot.calibration.write.confirm.unanswered")}</p>
        {why.namesSerialFirmware && (
          <p className={UNCHECKED_CLASS}>{t("iot.calibration.write.ambitSerialFirmware")}</p>
        )}
      </>
    );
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
          {unchecked !== undefined && renderUnchecked(unchecked)}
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
