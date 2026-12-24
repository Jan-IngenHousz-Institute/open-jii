import { useCallback } from "react";
import { isNotComputed } from "~/features/calibration/domain/block-reasons";
import type { FitCheck } from "~/features/calibration/domain/block-reasons";
import { coefficientText } from "~/features/calibration/domain/coefficient-text";
import { useTranslation } from "~/shared/i18n";

const OPEN_BOUNDS: Record<string, string> = { min: "-∞", max: "∞" };

function valueText(name: string, value: string | number | null): string {
  if (typeof value === "string") return value;
  if (value === null) return OPEN_BOUNDS[name] ?? "";
  // A count or a whole bound is exact, whatever its length.
  return Number.isInteger(value) ? value.toString() : coefficientText(value);
}

/** A failed check in the phone's own words, with the value the fit found and the bound it broke. */
export function useCheckSentence() {
  const { t } = useTranslation("calibration");

  return useCallback(
    (check: FitCheck): string => {
      const values = Object.fromEntries(
        Object.entries(check.values).map(([name, value]) => [name, valueText(name, value)]),
      );
      return isNotComputed(check)
        ? t(`checkNotComputed.${check.code}`, values)
        : t(`check.${check.code}`, values);
    },
    [t],
  );
}
