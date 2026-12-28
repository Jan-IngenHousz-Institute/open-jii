"use client";

import { PanelCard } from "@/components/iot-devices/monitoring/panel-card";

import type { CalibrationRunParams } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n/client";

/** The values the run was recorded with, shown as submitted. */
export function CalibrationRunSettings({ settings }: { settings: CalibrationRunParams }) {
  const { t } = useTranslation("iot");

  const entries = Object.entries(settings);

  function formatSetting(value: CalibrationRunParams[string]) {
    if (typeof value === "boolean") {
      return value ? t("iot.calibration.run.settingTrue") : t("iot.calibration.run.settingFalse");
    }
    return String(value);
  }

  // An empty name, or one with a space at either end, would not read as such on the page.
  function formatName(name: string) {
    const isPadded = name === "" || name.trim() !== name;
    return isPadded ? JSON.stringify(name) : name;
  }

  function renderSetting([name, value]: (typeof entries)[number]) {
    return (
      <div key={name} className="contents">
        <dt className="text-muted-foreground whitespace-pre-wrap break-all">{formatName(name)}</dt>
        <dd className="whitespace-pre-wrap break-all font-mono text-xs">{formatSetting(value)}</dd>
      </div>
    );
  }

  return (
    <PanelCard title={t("iot.calibration.run.runSettings")}>
      <dl className="grid grid-cols-[fit-content(40%)_1fr] gap-x-4 gap-y-1 text-sm">
        {entries.map(renderSetting)}
      </dl>
    </PanelCard>
  );
}
