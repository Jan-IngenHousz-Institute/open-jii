"use client";

import { BENCH_FLASH_FAMILIES } from "@/util/firmware-family";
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
  onChange: (family: BenchFlashFamily) => void;
}

const isBenchFlashFamily = (value: string): value is BenchFlashFamily =>
  BENCH_FLASH_FAMILIES.some((family) => family === value);

/** Families can share a chip, so the operator names the family rather than the unit telling it. */
export function FlashUnitFamilySelect({ value, onChange }: FlashUnitFamilySelectProps) {
  const { t } = useTranslation("iot");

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
      <Select value={value} onValueChange={handleChange}>
        <SelectTrigger aria-label={t("iot.devices.flashUnit.family")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>{BENCH_FLASH_FAMILIES.map(renderOption)}</SelectContent>
      </Select>
    </div>
  );
}
