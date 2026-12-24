"use client";

import type { BenchRefusal } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";

import { useTranslation } from "@repo/i18n";

interface GroupBenchUnitRefusalProps {
  refusal: BenchRefusal;
}

/** Why a unit reported no serial, with what the unit printed as it printed it. */
export function GroupBenchUnitRefusal({ refusal }: GroupBenchUnitRefusalProps) {
  const { t } = useTranslation("iot");
  const unitMessage = "unitMessage" in refusal ? refusal.unitMessage : "";
  const hasUnitMessage = unitMessage !== "";

  return (
    <div className="space-y-1">
      <p role="alert" className="text-destructive text-sm">
        {t(`iot.groups.bench.unit.refused.${refusal.code}`, { ...refusal })}
      </p>
      {hasUnitMessage && (
        <p className="text-xs">
          <span className="text-muted-foreground">{t("iot.groups.bench.unit.fromDevice")} </span>
          <span className="whitespace-pre-wrap font-mono">{unitMessage}</span>
        </p>
      )}
    </div>
  );
}
