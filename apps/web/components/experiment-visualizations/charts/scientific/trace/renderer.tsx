"use client";

import { PlotlyChart } from "@/components/charts/plotly-chart";
import { useMemo } from "react";

import { useTranslation } from "@repo/i18n";
import type { PlotlyChartProps } from "@repo/ui/components/charts/plotly-chart";
import { useChartThemeRefresh } from "@repo/ui/components/charts/use-chart-theme-refresh";
import { useChartSizing } from "@repo/ui/components/charts/use-is-compact";
import { createBaseLayout, createPlotlyConfig } from "@repo/ui/components/charts/utils";

import { narrowChartConfig } from "../../chart-config";
import { ChartFrame } from "../../chart-frame";
import { ChartWithReadNotice } from "../../chart-with-read-notice";
import { getCategoryColor } from "../../colors/palettes";
import { firstDataSourceByRole } from "../../data/data-sources";
import { useChartData } from "../../hooks/use-chart-data";
import type { ChartRendererProps } from "../../types";
import { TRACE_MARKER_SIZE, transformTraceRows } from "./transform";

const TRACE_COLOR = getCategoryColor(0);

export function TraceRenderer({ visualization, experimentId, data }: ChartRendererProps) {
  const { t } = useTranslation("experimentVisualizations");
  const { dataSources } = visualization.dataConfig;
  const values = firstDataSourceByRole(dataSources, "values")?.source.columnName ?? "";
  const times = firstDataSourceByRole(dataSources, "times")?.source.columnName;
  const { rows, isLoading, isRefreshing, error, truncation } = useChartData(
    visualization,
    experimentId,
    data,
    { enabled: Boolean(values) },
  );
  const { curves, hasPairedValues, xAxisType, skippedRows } = useMemo(
    () => transformTraceRows(rows, values, times),
    [rows, values, times],
  );
  const plotData = useMemo<PlotlyChartProps["data"]>(
    () =>
      curves.map(({ x, y, mode, rowIndex, markerSizes }) => ({
        type: "scattergl",
        x,
        y,
        mode,
        name: t("workspace.charts.traceMeasurement", { index: rowIndex + 1 }),
        opacity: 0.3,
        line: { color: TRACE_COLOR, width: 1.5 },
        marker: { color: TRACE_COLOR, size: markerSizes ?? TRACE_MARKER_SIZE },
        showlegend: false,
        connectgaps: false,
      })),
    [curves, t],
  );
  const config = narrowChartConfig(visualization);
  const xAxisTitle = hasPairedValues
    ? xAxisType === "date"
      ? t("workspace.charts.traceTime")
      : "t"
    : times?.length
      ? times
      : t("workspace.shelves.traceSample");
  const plotConfig = useMemo(
    () => ({ ...config, xAxisTitle, xAxisType, yAxisTitle: values, showLegend: false }),
    [config, values, xAxisTitle, xAxisType],
  );
  const hasRows = curves.length > 0;
  const frame = (
    <ChartFrame
      visualization={visualization}
      experimentId={experimentId}
      isLoading={isLoading}
      isRefreshing={isRefreshing}
      error={error}
      hasRows={hasRows}
      truncation={truncation}
    >
      <div className="flex h-full min-h-0 flex-col">
        <TracePlot data={plotData} config={plotConfig} />
        {hasPairedValues && (
          <p className="text-muted-foreground px-3 py-1 text-xs">
            {t("workspace.shelves.traceEmbeddedTimes")}
          </p>
        )}
        {skippedRows > 0 && (
          <p className="text-muted-foreground px-3 py-1 text-xs">
            {t("workspace.charts.traceRowsSkipped", { count: skippedRows })}
          </p>
        )}
      </div>
    </ChartFrame>
  );
  return !hasRows && !isLoading && !error && truncation ? (
    <ChartWithReadNotice truncation={truncation}>{frame}</ChartWithReadNotice>
  ) : (
    frame
  );
}

function TracePlot({
  data,
  config,
}: {
  data: PlotlyChartProps["data"];
  config: ReturnType<typeof narrowChartConfig>;
}) {
  const [ref, sizing] = useChartSizing<HTMLDivElement>();
  const themeVersion = useChartThemeRefresh();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Theme colors are read by createBaseLayout.
  const layout = useMemo(() => createBaseLayout(config, sizing), [config, sizing, themeVersion]);
  const plotlyConfig = useMemo(() => createPlotlyConfig(config, sizing), [config, sizing]);
  return (
    <div ref={ref} className="min-h-0 flex-1">
      <PlotlyChart data={data} layout={layout} config={plotlyConfig} />
    </div>
  );
}
