"use client";

import { CheckCircle2, XCircle } from "lucide-react";

import { useTranslation } from "@repo/i18n";

import type { SessionUnit } from "./session-unit";

interface CalibrationSessionTallyProps {
  units: SessionUnit[];
}

/** How far along the sitting is, and whether the unit in hand has already had its turn. */
export function CalibrationSessionTally({ units }: CalibrationSessionTallyProps) {
  const { t } = useTranslation("iot");

  const recorded = units.filter((unit) => unit.outcome === "recorded").length;

  function renderUnit(unit: SessionUnit) {
    const isRecorded = unit.outcome === "recorded";

    return (
      <li key={unit.runId} className="flex items-center gap-2">
        {isRecorded ? (
          <CheckCircle2 className="size-3.5 shrink-0 text-status-active" aria-hidden />
        ) : (
          <XCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-xs">
          {unit.deviceName ?? unit.serial}
        </span>
        {unit.reason !== undefined && (
          <span className="shrink-0 truncate text-xs text-muted-foreground">{unit.reason}</span>
        )}
      </li>
    );
  }

  return (
    <section className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {t("iot.calibration.sitting.thisSitting")}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {t("iot.calibration.sitting.recordedOf", { recorded, total: units.length })}
        </p>
      </div>
      <ul className="space-y-1">{units.map(renderUnit)}</ul>
    </section>
  );
}
