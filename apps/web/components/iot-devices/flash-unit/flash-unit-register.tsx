"use client";

import { useCreateRequest } from "@/components/shortcuts/create-request";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { Plus } from "lucide-react";
import { useCallback, useState } from "react";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { RegisterIotDeviceDialog } from "../register-iot-device-dialog";

interface FlashUnitRegisterProps {
  family: BenchFlashFamily;
  serial: string;
  onRegistered: (device: IotDevice) => void;
}

/**
 * A unit nobody registered is registered where it sits, and the page keeps its port. The
 * section's create requests open this Register while it is offered.
 */
export function FlashUnitRegister({ family, serial, onRegistered }: FlashUnitRegisterProps) {
  const { t } = useTranslation("iot");
  const [isOpen, setIsOpen] = useState(false);

  const openDialog = useCallback(() => setIsOpen(true), []);
  // The settings image an Ambyte's flash issues carries the device's name.
  const requiresName = family === "ambyte";

  useCreateRequest("devices", openDialog);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <p className="text-sm">{t("iot.devices.flashUnit.unregistered", { mac: serial })}</p>
      <Button type="button" variant="outline" size="sm" onClick={openDialog}>
        <Plus className="mr-2 size-4" aria-hidden />
        {t("iot.devices.flashUnit.register")}
      </Button>
      <RegisterIotDeviceDialog
        open={isOpen}
        onOpenChange={setIsOpen}
        defaultSerialNumber={serial}
        deviceType={family}
        onRegistered={onRegistered}
        requiresName={requiresName}
      />
    </div>
  );
}
