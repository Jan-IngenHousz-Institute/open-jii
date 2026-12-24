"use client";

import { FirmwareFlashFailure } from "@/components/iot-devices/firmware/firmware-flash-failure";
import { FirmwareFlashOutcomeBadge } from "@/components/iot-devices/firmware/firmware-flash-outcome-badge";
import { useLocale } from "@/hooks/useLocale";
import { formatDateTimeWithYear } from "@/util/date";

import type { IotDeviceGroupLatestAction } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";

interface GroupBenchFlashLatestRowProps {
  label: string;
  action: IotDeviceGroupLatestAction;
}

/** A member's latest flash or credentials write in the device action record. */
export function GroupBenchFlashLatestRow({ label, action }: GroupBenchFlashLatestRowProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const when = formatDateTimeWithYear(action.startedAt, locale);
  const summary =
    action.kind === "flash"
      ? t("iot.groups.bench.flash.row.lastFlash", { version: action.written.version, when })
      : t("iot.groups.bench.credentials.lastWrite", { when });

  return (
    <li className="space-y-1.5 py-2">
      <div className="flex items-center gap-2 max-sm:flex-wrap max-sm:gap-y-1.5">
        <span className="min-w-0 flex-1 shrink break-words text-sm max-sm:basis-full sm:truncate">
          {label}
        </span>
        <FirmwareFlashOutcomeBadge outcome={action.outcome} />
      </div>
      <p className="text-muted-foreground text-xs">{summary}</p>
      {action.failure !== null && <FirmwareFlashFailure failure={action.failure} />}
    </li>
  );
}
