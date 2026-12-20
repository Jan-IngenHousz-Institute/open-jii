"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";

import type { UnitNameWrite } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n/client";

/** What the unit was called before the run wrote the device's name, and what it read back. */
export function CalibrationRunUnitName({ unitName }: { unitName: UnitNameWrite }) {
  const { t } = useTranslation("iot");

  return (
    <PanelCard title={t("iot.calibration.run.unitName")}>
      <dl className="grid grid-cols-[fit-content(40%)_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">{t("iot.calibration.run.unitNameBefore")}</dt>
        <dd className="break-all font-mono">
          {unitName.before ?? (
            <span className="text-muted-foreground font-sans">
              {t("iot.calibration.run.unitNameNone")}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">{t("iot.calibration.run.unitNameAfter")}</dt>
        <dd className="break-all font-mono">{unitName.after}</dd>
      </dl>
    </PanelCard>
  );
}
