"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";

import type { CalibrationRunParams } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n/client";

/** The values the caller started the run with, which the fit script read, shown as submitted. */
export function CalibrationRunSettings({ settings }: { settings: CalibrationRunParams }) {
  const { t } = useTranslation("iot");

  const entries = Object.entries(settings);

  function formatSetting(value: CalibrationRunParams[string]) {
    if (typeof value === "boolean") {
      return value ? t("iot.calibration.run.settingTrue") : t("iot.calibration.run.settingFalse");
    }
    return String(value);
  }

  function renderSetting([name, value]: (typeof entries)[number]) {
    return (
      <div key={name} className="contents">
        <dt className="text-muted-foreground">{name}</dt>
        <dd className="whitespace-pre-wrap break-all font-mono text-xs">{formatSetting(value)}</dd>
      </div>
    );
  }

  return (
    <PanelCard title={t("iot.calibration.run.runSettings")}>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        {entries.map(renderSetting)}
      </dl>
    </PanelCard>
  );
}
