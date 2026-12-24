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

interface FirmwareFlashUncheckedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deviceName: string;
  /** The serial the device is registered as, which nothing its unit reports can match. */
  serial: string;
  version: string;
  onConfirm: () => void;
}

/** The platform cannot tell whose unit is on the port, so the person holding it says so first. */
export function FirmwareFlashUncheckedDialog({
  open,
  onOpenChange,
  deviceName,
  serial,
  version,
  onConfirm,
}: FirmwareFlashUncheckedDialogProps) {
  const { t } = useTranslation("iot");

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("iot.devices.firmware.flash.unchecked.title", { version, name: deviceName })}
          </AlertDialogTitle>
          <p className="font-mono text-sm">
            {t("iot.devices.firmware.flash.unchecked.serial", { serial })}
          </p>
          <AlertDialogDescription>
            {t("iot.devices.firmware.flash.unchecked.body")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("iot.devices.firmware.flash.unchecked.cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {t("iot.devices.firmware.flash.unchecked.action")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
