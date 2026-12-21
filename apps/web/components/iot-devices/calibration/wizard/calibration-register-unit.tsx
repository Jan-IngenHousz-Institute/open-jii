"use client";

import { Plus } from "lucide-react";
import { useState } from "react";

import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { RegisterIotDeviceDialog } from "../../register-iot-device-dialog";
import { offersRegister, registerPrefill } from "./unit-on-port";
import type { UnitOnPort } from "./unit-on-port";

interface CalibrationRegisterUnitProps {
  family: CalibrationFamily;
  unit: UnitOnPort;
  onRegistered: (device: IotDevice) => void;
}

/** A unit nobody registered is registered where it sits, and the sitting carries on with it. */
export function CalibrationRegisterUnit({
  family,
  unit,
  onRegistered,
}: CalibrationRegisterUnitProps) {
  const { t } = useTranslation("iot");
  const [isOpen, setIsOpen] = useState(false);

  if (!offersRegister(unit)) {
    return null;
  }

  const prefill = registerPrefill(unit);

  function openDialog() {
    setIsOpen(true);
  }

  const message =
    unit.kind === "unregistered"
      ? t("iot.calibration.sitting.unregistered", { serial: unit.serial })
      : t("iot.calibration.sitting.registerHint");

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <p className="text-sm">{message}</p>
      <Button type="button" variant="outline" size="sm" onClick={openDialog}>
        <Plus className="mr-2 size-4" aria-hidden />
        {t("iot.calibration.sitting.register")}
      </Button>
      {/* Keyed by what the unit reported: the form takes its defaults when it mounts. */}
      <RegisterIotDeviceDialog
        key={`${prefill.serialNumber}|${prefill.reportedAddressPart ?? ""}`}
        open={isOpen}
        onOpenChange={setIsOpen}
        defaultSerialNumber={prefill.serialNumber}
        defaultDeviceType={family}
        reportedAddressPart={prefill.reportedAddressPart}
        onRegistered={onRegistered}
      />
    </div>
  );
}
