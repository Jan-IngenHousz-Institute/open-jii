"use client";

import { FirmwareFlashFailure } from "@/components/iot-devices/firmware/firmware-flash-failure";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";

import { useTranslation } from "@repo/i18n";

import type { StepReason } from "./session-unit";

/** Why a unit's step failed, read from its row so the operator can decide whether to try it again. */
export function CalibrationStepReason({ reason }: { reason: StepReason }) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  switch (reason.source) {
    case "platform":
      return (
        <p className="text-muted-foreground text-xs">
          <ApiErrorDetail error={reason.error} />
        </p>
      );
    case "bench":
      return (
        <p className="text-muted-foreground text-xs">
          {reason.headline}
          {reason.detail !== undefined && (
            <span className="mt-1 block break-words font-mono">{reason.detail}</span>
          )}
        </p>
      );
    case "flash":
      // A flash that stopped before its row was started names no step.
      return reason.step === undefined ? (
        <p className="text-muted-foreground text-xs">
          {describeReason(reason.reason.code, reason.reason.values, t, locale) ??
            reason.reason.code}
        </p>
      ) : (
        <FirmwareFlashFailure
          failure={{
            step: reason.step,
            code: reason.reason.code,
            values: reason.reason.values,
            deviceMessage: reason.deviceMessage,
          }}
        />
      );
  }
}
