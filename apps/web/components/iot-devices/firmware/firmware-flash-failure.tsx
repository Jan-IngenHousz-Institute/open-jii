"use client";

import { BENCH_FLASH_STEPS } from "@/hooks/iot/useBenchFlash/bench-flash";
import type { BenchFlashStep } from "@/hooks/iot/useBenchFlash/bench-flash";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";

import type { DeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { useTranslation } from "@repo/i18n";

const isNamedStep = (step: string): step is BenchFlashStep =>
  BENCH_FLASH_STEPS.some((named) => named === step);

/** Where a flash stopped and why. A step this page has no name for shows as it was stored. */
export function FirmwareFlashFailure({ failure }: { failure: DeviceActionFailure }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const step = isNamedStep(failure.step)
    ? t(`iot.devices.firmware.flashes.step.${failure.step}`)
    : failure.step;
  const sentence = describeReason(failure.code, failure.values, t, locale) ?? failure.code;

  return (
    <div className="space-y-1.5">
      <p className="text-destructive text-sm">
        <span className="font-medium">{t("iot.devices.firmware.flashes.stoppedAt", { step })}</span>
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
