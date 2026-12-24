"use client";

import { FirmwareFlashFailure } from "@/components/iot-devices/firmware/firmware-flash-failure";
import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";

import { useTranslation } from "@repo/i18n";

import { CalibrationUnitRefusalText } from "./calibration-unit-refusal-text";
import type { StepReason } from "./session-unit";

/** Why a unit's step failed or was left out, read from its row so the operator can decide what next. */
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
        <p className="text-muted-foreground break-words text-xs">
          {reason.headline}
          {reason.detail !== undefined && <ApiErrorDetail error={reason.detail} />}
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
          isUnrecorded={reason.isUnrecorded}
        />
      );
    case "refused":
      return (
        <p className="text-muted-foreground text-xs">
          <CalibrationUnitRefusalText refusal={reason.refusal} />
        </p>
      );
    case "fit":
      return (
        <p className="text-muted-foreground break-words text-xs">
          {t("iot.calibration.review.computeFailed")}
          {reason.message !== null && (
            <ApiErrorDetail error={{ kind: "message", text: reason.message }} />
          )}
        </p>
      );
  }
}
