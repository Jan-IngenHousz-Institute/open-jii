"use client";

import { useLocale } from "@/hooks/useLocale";
import { formatDateTimeWithYear } from "@/util/date";
import { isSameFirmwareVersion } from "@/util/firmware-family";

import type { FlashAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { useTranslation } from "@repo/i18n";

import { FirmwareFlashFailure } from "./firmware-flash-failure";
import { FirmwareFlashOutcomeBadge } from "./firmware-flash-outcome-badge";

export function FirmwareFlashRow({ flash }: { flash: FlashAction }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  // A release candidate can ship the stable release's image, so its tag is worth naming.
  const isTagDistinct = !isSameFirmwareVersion(flash.written.version, flash.written.tag);

  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-semibold">{flash.written.version}</span>
        {isTagDistinct && (
          <span className="text-muted-foreground text-xs">
            {t("iot.devices.firmware.flashes.release", { tag: flash.written.tag })}
          </span>
        )}
        <FirmwareFlashOutcomeBadge outcome={flash.outcome} />
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">
          {formatDateTimeWithYear(flash.startedAt, locale)}
        </span>
      </div>

      <p className="text-muted-foreground text-xs">
        {t("iot.devices.firmware.flashes.by", { name: flash.performedBy.name })}
      </p>

      {flash.failure !== null && <FirmwareFlashFailure failure={flash.failure} />}
    </li>
  );
}
