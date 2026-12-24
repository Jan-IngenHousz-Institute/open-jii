"use client";

import { resolveDeviceLabel } from "@/util/device-presentation";

import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { isComparableSerial } from "@repo/api/domains/iot/iot.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";

interface CalibrationSittingUncheckedProps {
  family: CalibrationFamily;
  /** The device the unit on the port is flashed as. */
  device: IotDevice;
}

/** Says that a unit is flashed as the device it was named by hand, which no check can confirm. */
export function CalibrationSittingUnchecked({ family, device }: CalibrationSittingUncheckedProps) {
  const { t } = useTranslation("iot");
  if (isComparableSerial(device.serialNumber, family)) return null;

  return (
    <p className="text-status-stale-foreground text-sm">
      {t("iot.calibration.sitting.flash.unchecked", {
        name: resolveDeviceLabel(device, t),
        serial: device.serialNumber,
      })}
    </p>
  );
}
