"use client";

import { useCreateRequest } from "@/components/shortcuts/create-request";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { Plus } from "lucide-react";
import { useCallback, useState } from "react";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { RegisterIotDeviceDialog } from "../register-iot-device-dialog";
import { UnitMayBeRegistered } from "../unit-may-be-registered";

interface FlashUnitRegisterProps {
  family: BenchFlashFamily;
  serial: string;
  /** The devices the unit may be, registered under serials that cannot be compared with it. */
  possibleDevices: IotDevice[];
  onRegistered: (device: IotDevice) => void;
}

/**
 * A unit nobody registered is registered where it sits, and the page keeps its port. The
 * section's create requests open this Register while it is offered.
 */
export function FlashUnitRegister({
  family,
  serial,
  possibleDevices,
  onRegistered,
}: FlashUnitRegisterProps) {
  const { t } = useTranslation("iot");
  const [isOpen, setIsOpen] = useState(false);

  const openDialog = useCallback(() => setIsOpen(true), []);
  // The settings image an Ambyte's flash issues carries the device's name.
  const requiresName = family === "ambyte";
  const mayBeRegistered = possibleDevices.length > 0;

  useCreateRequest("devices", openDialog);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      {mayBeRegistered ? (
        <UnitMayBeRegistered serial={serial} devices={possibleDevices} />
      ) : (
        <p className="text-sm">{t("iot.devices.flashUnit.unregistered", { mac: serial })}</p>
      )}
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
