"use client";

import { FirmwareFlashFailure } from "@/components/iot-devices/firmware/firmware-flash-failure";
import { FirmwareFlashOutcomeBadge } from "@/components/iot-devices/firmware/firmware-flash-outcome-badge";
import { useLocale } from "@/hooks/useLocale";
import { formatDateTimeWithYear } from "@/util/date";

import type { FlashAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { useTranslation } from "@repo/i18n";

interface GroupBenchFlashLatestRowProps {
  label: string;
  flash: FlashAction;
}

/** A member's latest flash in the device action record, as its Firmware tab lists it. */
export function GroupBenchFlashLatestRow({ label, flash }: GroupBenchFlashLatestRowProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  return (
    <li className="space-y-1.5 py-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
        <FirmwareFlashOutcomeBadge outcome={flash.outcome} />
      </div>
      <p className="text-muted-foreground text-xs">
        {t("iot.groups.bench.flash.row.lastFlash", {
          version: flash.written.version,
          when: formatDateTimeWithYear(flash.startedAt, locale),
        })}
      </p>
      {flash.failure !== null && <FirmwareFlashFailure failure={flash.failure} />}
    </li>
  );
}
