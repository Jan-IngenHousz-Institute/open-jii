"use client";

import { useLocale } from "@/hooks/useLocale";
import { describeReason } from "@/util/apiError";

import { useTranslation } from "@repo/i18n";

import type { UnitRefusal } from "./unit-admission";

interface CalibrationUnitRefusalTextProps {
  refusal: UnitRefusal;
  /** A session that writes starts no run, so a wrong unit is refused in a write's words. */
  isWrite?: boolean;
}

/** Why the unit on the port may not be measured or written, in one sentence. */
export function CalibrationUnitRefusalText({
  refusal,
  isWrite = false,
}: CalibrationUnitRefusalTextProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  switch (refusal.kind) {
    case "wrongFamily":
      return t("iot.calibration.connect.wrongFamily", {
        expected: refusal.expected,
        actual: refusal.actual,
      });
    case "wrongUnit":
      return t(isWrite ? "iot.calibration.write.wrongUnit" : "iot.calibration.connect.wrongUnit", {
        reported: refusal.reported,
        expected: refusal.expected,
      });
    case "benchReference":
      return describeReason("BENCH_REFERENCE", { deviceSerial: refusal.deviceSerial }, t, locale);
    case "noEditAccess":
      return t("iot.calibration.editAccessNeeded");
  }
}
