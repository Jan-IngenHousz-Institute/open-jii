"use client";

import { formatList } from "@/components/calibrations/format-list";
import { useLocale } from "@/hooks/useLocale";
import { resolveDeviceLabel } from "@/util/device-presentation";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";

const MAX_NAMED = 3;

interface UnitMayBeRegisteredProps {
  /** The serial the unit reported, which no device has. */
  serial: string;
  /** The devices whose registered serial cannot be compared with it. */
  devices: IotDevice[];
}

/** The devices a unit may be, for the person who holds it to tell before registering it. */
export function UnitMayBeRegistered({ serial, devices }: UnitMayBeRegisteredProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  const named = devices
    .slice(0, MAX_NAMED)
    .map((device) => `${resolveDeviceLabel(device, t)} (${device.serialNumber})`);
  const unnamed = devices.length - named.length;
  const rest = unnamed > 0 ? [t("iot.devices.unitLookup.mayBeMore", { count: unnamed })] : [];

  return (
    <p className="text-sm">
      {t("iot.devices.unitLookup.mayBeRegistered", {
        count: devices.length,
        serial,
        devices: formatList(locale, [...named, ...rest]),
      })}
    </p>
  );
}
