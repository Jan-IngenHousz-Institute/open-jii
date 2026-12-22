import { DateTime } from "luxon";
import { useCallback } from "react";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";

/** A refusal in the phone's own words, its code's values filled in. */
export function useRefusalSentence() {
  const { t, i18n } = useTranslation("calibration");

  return useCallback(
    (refusal: CalibrationRefusal): string => {
      if (refusal.kind !== "reason") {
        return t(`refusal.${refusal.kind}`);
      }

      const { reason } = refusal;
      if (reason.code === "CALIBRATION_SUPERSEDED") {
        const at = DateTime.fromISO(reason.details.supersededAt)
          .setLocale(luxonLocale(i18n.language))
          .toLocaleString(DateTime.DATETIME_MED);
        return t("refusal.CALIBRATION_SUPERSEDED", { supersededAt: at });
      }
      if (reason.code === "FIRMWARE_OUT_OF_RANGE") {
        return t("refusal.FIRMWARE_OUT_OF_RANGE", {
          firmwareVersion: reason.details.firmwareVersion,
        });
      }
      return t(`refusal.${reason.code}`, reason.details);
    },
    [i18n.language, t],
  );
}
