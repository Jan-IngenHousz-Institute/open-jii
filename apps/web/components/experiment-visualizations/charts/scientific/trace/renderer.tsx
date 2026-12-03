"use client";

import { TracePlot } from "@/components/charts/trace";
import { useMemo } from "react";

import { useTranslation } from "@repo/i18n";

import { narrowChartConfig } from "../../chart-config";
import { ChartFrame } from "../../chart-frame";
import { ChartWithReadNotice } from "../../chart-with-read-notice";
import { getCategoryColor } from "../../colors/palettes";
import { firstDataSourceByRole } from "../../data/data-sources";
import { useChartData } from "../../hooks/use-chart-data";
import type { ChartRendererProps } from "../../types";
import { transformTraceRows } from "./transform";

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
  const { curves, hasPairedValues, hasMixedTimes, xAxisType, skippedRows, omittedCurves } = useMemo(
    () => transformTraceRows(rows, values, times),
    [rows, values, times],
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
      notice={hasMixedTimes ? t("workspace.charts.traceMixedTimes") : undefined}
      truncation={truncation}
    >
      <div className="flex h-full min-h-0 flex-col">
        <TracePlot
          curves={curves}
          measurementLabel={t("workspace.charts.traceMeasurement", { index: "%{customdata}" })}
          hasMixedTimes={hasMixedTimes}
          color={TRACE_COLOR}
          config={plotConfig}
        />
        {hasPairedValues && (
          <p className="text-muted-foreground px-3 py-1 text-xs">
            {t("workspace.shelves.traceEmbeddedTimes")}
          </p>
        )}
      </div>
    </ChartFrame>
  );
  const showEmptyReadNotice = !hasRows && !isLoading && !error && truncation;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        {showEmptyReadNotice ? (
          <ChartWithReadNotice truncation={truncation}>{frame}</ChartWithReadNotice>
        ) : (
          frame
        )}
      </div>
      {!isLoading && !error && skippedRows > 0 && (
        <p className="text-muted-foreground px-3 py-1 text-xs">
          {t("workspace.charts.traceRowsSkipped", { count: skippedRows })}
        </p>
      )}
      {!isLoading && !error && omittedCurves > 0 && (
        <p className="text-muted-foreground px-3 py-1 text-xs">
          {t("workspace.charts.traceDrawingLimit", { count: omittedCurves })}
        </p>
      )}
    </div>
  );
}
