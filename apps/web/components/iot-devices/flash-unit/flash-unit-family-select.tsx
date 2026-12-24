"use client";

import { BENCH_FLASH_FAMILIES, isBenchFlashFamily } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { getSensorFamilyLabel } from "@/util/sensor-family";

import { useTranslation } from "@repo/i18n";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

interface FlashUnitFamilySelectProps {
  value: BenchFlashFamily;
  /** A settings image held for a unit of this family would be lost with another. */
  holdsImage: boolean;
  /** A flash goes on when its panel leaves the page, and another family could pick its port. */
  isFlashing: boolean;
  /** The read holds the unit's port, so another family would find it in use. */
  isIdentifying: boolean;
  onChange: (family: BenchFlashFamily) => void;
}

/** Families can share a chip, so the operator names the family rather than the unit telling it. */
export function FlashUnitFamilySelect({
  value,
  holdsImage,
  isFlashing,
  isIdentifying,
  onChange,
}: FlashUnitFamilySelectProps) {
  const { t } = useTranslation("iot");
  const isHeld = holdsImage || isFlashing;

  function handleChange(next: string) {
    if (isBenchFlashFamily(next)) {
      onChange(next);
    }
  }

  function renderOption(family: BenchFlashFamily) {
    return (
      <SelectItem key={family} value={family}>
        {getSensorFamilyLabel(family)}
      </SelectItem>
    );
  }

  return (
    <div className="max-w-xs space-y-2">
      <p className="text-sm font-medium">{t("iot.devices.flashUnit.family")}</p>
      <Select value={value} onValueChange={handleChange} disabled={isHeld || isIdentifying}>
        <SelectTrigger aria-label={t("iot.devices.flashUnit.family")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>{BENCH_FLASH_FAMILIES.map(renderOption)}</SelectContent>
      </Select>
      {isHeld && (
        <p className="text-muted-foreground text-xs">
          {isFlashing
            ? t("iot.devices.flashUnit.familyFlashing")
            : t("iot.devices.flashUnit.familyHeld")}
        </p>
      )}
    </div>
  );
}
