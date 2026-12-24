"use client";

import { BENCH_FLASH_STEPS, isBeforeFirstWrite } from "@/hooks/iot/useBenchFlash/bench-flash";
import type { BenchFlashStep } from "@/hooks/iot/useBenchFlash/bench-flash";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";

import type { DeviceActionFailure } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { useTranslation } from "@repo/i18n";

const isNamedStep = (step: string): step is BenchFlashStep =>
  BENCH_FLASH_STEPS.some((named) => named === step);

interface FirmwareFlashFailureProps {
  failure: DeviceActionFailure;
  /** The platform did not take the failure, so its record still says the flash is running. */
  isUnrecorded?: boolean;
}

/**
 * Where a flash stopped, whether anything was written by then, and why. A step this page has no
 * name for shows as it was stored.
 */
export function FirmwareFlashFailure({ failure, isUnrecorded = false }: FirmwareFlashFailureProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const sentence = describeReason(failure.code, failure.values, t, locale) ?? failure.code;

  function stoppedAt(stored: string) {
    if (!isNamedStep(stored)) {
      return t("iot.devices.firmware.flashes.stoppedAt", { step: stored });
    }

    const step = t(`iot.devices.firmware.flashes.step.${stored}`);
    return isBeforeFirstWrite(stored)
      ? t("iot.devices.firmware.flashes.stoppedBeforeWriting", { step })
      : t("iot.devices.firmware.flashes.stoppedAt", { step });
  }

  return (
    <div className="space-y-1.5">
      <p className="text-destructive text-sm">
        <span className="font-medium">{stoppedAt(failure.step)}</span>
        {" · "}
        {sentence}
      </p>
      {isUnrecorded && (
        <p className="text-muted-foreground text-xs">
          {t("iot.devices.firmware.flashes.notRecorded")}
        </p>
      )}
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
