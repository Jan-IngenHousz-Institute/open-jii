import { DateTime } from "luxon";
import { useCallback } from "react";
import type { z } from "zod";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";

import type { zReleasedFirmwareRange } from "@repo/api/shared/errors";

type FirmwareRange = z.infer<typeof zReleasedFirmwareRange>;

/**
 * A refusal in the phone's own words, its code's values filled in. One under a code the phone does
 * not know keeps the server's sentence, which says more than the phone could.
 */
export function useRefusalSentence() {
  const { t, i18n } = useTranslation("calibration");

  const rangeInWords = useCallback(
    ({ minFirmwareVersion: oldest, maxFirmwareVersion: newest }: FirmwareRange): string => {
      if (oldest !== null && newest !== null) {
        return t("firmwareRange.between", { oldest, newest });
      }
      if (oldest !== null) {
        return t("firmwareRange.from", { oldest });
      }
      if (newest !== null) {
        return t("firmwareRange.upTo", { newest });
      }
      return t("firmwareRange.any");
    },
    [t],
  );

  const rangesInWords = useCallback(
    (released: FirmwareRange[]): string => {
      const ranges = [...released].sort((a, b) => a.version - b.version).map(rangeInWords);
      return [...new Set(ranges)].join(", ");
    },
    [rangeInWords],
  );

  return useCallback(
    (refusal: CalibrationRefusal): string => {
      if (refusal.kind === "refused" && refusal.message !== null) {
        return t("refusal.refusedBecause", { message: refusal.message });
      }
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
          ranges: rangesInWords(reason.details.ranges),
        });
      }
      if (reason.code === "FIRMWARE_NOT_REPORTED") {
        return t("refusal.FIRMWARE_NOT_REPORTED", {
          ranges: rangesInWords(reason.details.ranges),
        });
      }
      return t(`refusal.${reason.code}`, reason.details);
    },
    [i18n.language, rangesInWords, t],
  );
}
