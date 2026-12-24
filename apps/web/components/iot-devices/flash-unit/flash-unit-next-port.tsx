"use client";

import { Usb } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

/** The way on from a unit that is not flashed here. */
export function FlashUnitNextPort({ onChoosePort }: { onChoosePort: () => void }) {
  const { t } = useTranslation("iot");

  return (
    <Button variant="outline" onClick={onChoosePort}>
      <Usb className="mr-2 size-4" aria-hidden />
      {t("iot.devices.firmware.flash.chooseOtherPort")}
    </Button>
  );
}
