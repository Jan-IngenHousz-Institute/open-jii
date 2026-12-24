"use client";

import { LineChart } from "@/components/charts/line-chart";
import { useLocale } from "@/hooks/useLocale";
import { memo } from "react";

import type { CalibrationDefinitionRunPoint } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import type { LineSeriesData } from "@repo/ui/components/charts/line-chart";
import { EmptyState } from "@repo/ui/components/empty-state";

import { CalibrationRunComparison } from "./calibration-run-comparison";

/** Past this many devices the legend takes the room of the lines, and hovering names a device. */
const MAX_LEGEND_DEVICES = 10;

// Named in the text because Plotly cuts the name it puts beside a hover label.
const POINT_HOVER = "<b>%{fullData.name}</b><br>%{x}<br>%{y}<extra></extra>";

interface CalibrationRunsChartProps {
  points: CalibrationDefinitionRunPoint[];
  /** Every run the reader may see, which can be more than the points plotted. */
  totalCount: number;
  block: string | undefined;
  coefficient: string;
}

/**
 * The chosen coefficient over time, one line per device. Memoised so that turning a page of the
 * table does not draw hundreds of lines again.
 */
export const CalibrationRunsChart = memo(function CalibrationRunsChart({
  points,
  totalCount,
  block,
  coefficient,
}: CalibrationRunsChartProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  const lines = CalibrationRunComparison.series(points, block, coefficient).map(
    ({ name, x, y }): LineSeriesData => ({
      name,
      x,
      y,
      mode: "lines+markers",
      hovertemplate: POINT_HOVER,
    }),
  );
  const hasLegend = lines.length <= MAX_LEGEND_DEVICES;
  const hasOlderRuns = totalCount > points.length;

  if (lines.length === 0) {
    return (
      <EmptyState
        size="inline"
        description={t("iot.calibration.runsTab.chartEmpty", { coefficient })}
      />
    );
  }

  return (
    <div className="space-y-1">
      <div className="h-64 w-full">
        <LineChart
          data={lines}
          config={{
            showLegend: hasLegend,
            showModeBar: true,
            modeBarStyle: "transparent",
            xAxisType: "date",
            yAxisTitle: coefficient,
          }}
        />
      </div>
      {hasOlderRuns && (
        <p className="text-muted-foreground text-xs">
          {t("iot.calibration.runsTab.chartNewest", {
            shown: points.length.toLocaleString(locale),
            total: totalCount.toLocaleString(locale),
          })}
        </p>
      )}
    </div>
  );
});
