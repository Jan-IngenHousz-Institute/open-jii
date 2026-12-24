"use client";

import { useTranslation } from "@repo/i18n";

import { CalibrationSessionUnitRow } from "./calibration-session-unit-row";
import { isRecorded } from "./session-unit";
import type { SessionUnit } from "./session-unit";

interface CalibrationSessionTallyProps {
  units: SessionUnit[];
}

/** How far along the sitting is, and where each unit's turn got to. */
export function CalibrationSessionTally({ units }: CalibrationSessionTallyProps) {
  const { t } = useTranslation("iot");

  const recorded = units.filter(isRecorded).length;

  function renderUnit(unit: SessionUnit) {
    return <CalibrationSessionUnitRow key={unit.turn} unit={unit} />;
  }

  return (
    <section className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
          {t("iot.calibration.sitting.thisSitting")}
        </p>
        <p className="text-muted-foreground text-xs tabular-nums">
          {t("iot.calibration.sitting.recordedOf", { recorded, total: units.length })}
        </p>
      </div>
      <ul className="space-y-2.5">{units.map(renderUnit)}</ul>
    </section>
  );
}
