"use client";

import type { BenchFlashFailure } from "@/hooks/iot/useBenchFlash/bench-flash";
import { describeReason } from "@/util/apiError";

import { useTranslation } from "@repo/i18n";

export function FirmwareFlashFailure({ failure }: { failure: BenchFlashFailure }) {
  const { t } = useTranslation("iot");
  const sentence = describeReason(failure.code, failure.values, t) ?? failure.code;

  return (
    <div role="alert" className="space-y-2">
      <p className="text-destructive text-sm">
        <span className="font-medium">
          {t("iot.devices.firmware.flash.failed", { step: failure.step })}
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
