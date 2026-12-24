"use client";

import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";
import { formatDateTimeWithYear } from "@/util/date";
import { isSameFirmwareVersion } from "@/util/firmware-family";

import type { FlashAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { useTranslation } from "@repo/i18n";

import { FirmwareFlashOutcomeBadge } from "./firmware-flash-outcome-badge";

export function FirmwareFlashRow({ flash }: { flash: FlashAction }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  // A release candidate can ship the stable release's image, so its tag is worth naming.
  const isTagDistinct = !isSameFirmwareVersion(flash.written.version, flash.written.tag);

  function renderFailure(failure: NonNullable<FlashAction["failure"]>) {
    const sentence = describeReason(failure.code, failure.values, t, locale) ?? failure.code;

    return (
      <div className="space-y-1.5">
        <p className="text-destructive text-sm">
          <span className="font-medium">
            {t("iot.devices.firmware.flashes.stoppedAt", { step: failure.step })}
          </span>
          {" · "}
          {sentence}
        </p>
        {failure.deviceMessage !== undefined && (
          <figure className="space-y-1">
            <figcaption className="text-muted-foreground text-xs">
              {t("iot.devices.firmware.flashes.deviceMessage")}
            </figcaption>
            <pre className="bg-muted overflow-x-auto whitespace-pre-wrap rounded-md px-2 py-1 font-mono text-xs">
              {failure.deviceMessage}
            </pre>
          </figure>
        )}
      </div>
    );
  }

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

      {flash.failure !== null && renderFailure(flash.failure)}
    </li>
  );
}
