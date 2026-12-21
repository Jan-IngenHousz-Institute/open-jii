"use client";

import { LineChart } from "@/components/charts/line-chart";

import { useTranslation } from "@repo/i18n";
import type { LineSeriesData } from "@repo/ui/components/charts/line-chart";
import { EmptyState } from "@repo/ui/components/empty-state";

import type { RunSeries } from "./calibration-run-comparison";

interface CalibrationRunsChartProps {
  series: RunSeries[];
  coefficient: string;
}

/** The chosen coefficient over time, one line per device. */
export function CalibrationRunsChart({ series, coefficient }: CalibrationRunsChartProps) {
  const { t } = useTranslation("iot");

  if (series.length === 0) {
    return (
      <EmptyState
        size="inline"
        description={t("iot.calibration.runsTab.chartEmpty", { coefficient })}
      />
    );
  }

  const lines: LineSeriesData[] = series.map((line) => ({
    name: line.name,
    x: line.x,
    y: line.y,
    mode: "lines+markers",
  }));

  return (
    <div className="h-64 w-full">
      <LineChart
        data={lines}
        config={{
          showLegend: true,
          showModeBar: true,
          modeBarStyle: "transparent",
          xAxisType: "date",
          yAxisTitle: coefficient,
        }}
      />
    </div>
  );
}
