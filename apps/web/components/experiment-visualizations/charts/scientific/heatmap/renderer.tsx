"use client";

import { Heatmap } from "@/components/charts/heatmap";
import { useContext, useLayoutEffect, useMemo } from "react";

import { useTranslation } from "@repo/i18n";

import { narrowChartConfig } from "../../chart-config";
import { ChartConfigError, ChartFrame } from "../../chart-frame";
import { useChartData } from "../../hooks/use-chart-data";
import type { ChartRendererProps } from "../../types";
import { HeatmapPreviewValueRange } from "./preview-value-range";
import type { HeatmapDegenerateReason, HeatmapTransformResult } from "./transform";
import { transformHeatmapData } from "./transform";

export function HeatmapRenderer({
  visualization,
  experimentId,
  data: providedData,
}: ChartRendererProps) {
  const { t, i18n } = useTranslation("experimentVisualizations");
  const previewValueRange = useContext(HeatmapPreviewValueRange);
  const locale = i18n.resolvedLanguage ?? i18n.language;

  const { rows, isLoading, isRefreshing, error, truncation } = useChartData(
    visualization,
    experimentId,
    providedData,
  );
  const chartConfig = narrowChartConfig(visualization);
  const dataSources = visualization.dataConfig.dataSources;

  // KEEP IN SYNC with the field reads in `transformHeatmapData`.
  const { series, degenerateReason, valueRange } = useMemo((): HeatmapTransformResult => {
    if (visualization.chartType !== "heatmap") {
      return { series: [], degenerateReason: null };
    }
    return transformHeatmapData(rows, dataSources, chartConfig, {
      dataPresent: t("workspace.style.heatmapDataPresent"),
      value: t("workspace.style.heatmapValue"),
      formatCutPoint: (cut) => cut.toLocaleString(locale, { maximumSignificantDigits: 21 }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- leaf-listed; see KEEP IN SYNC comment.
  }, [
    rows,
    dataSources,
    visualization.chartType,
    t,
    locale,
    chartConfig.heatmapColorMode,
    chartConfig.heatmapThresholds,
    chartConfig.heatmapColorscale,
    chartConfig.heatmapReverseScale,
    chartConfig.heatmapShowColorbar,
    chartConfig.heatmapColorbarTitle,
    chartConfig.heatmapZsmooth,
    chartConfig.heatmapShowText,
    chartConfig.heatmapTextDecimals,
  ]);

  useLayoutEffect(() => {
    if (!previewValueRange) return;
    previewValueRange.current = valueRange;
    return () => {
      previewValueRange.current = undefined;
    };
  }, [previewValueRange, valueRange]);

  if (visualization.chartType !== "heatmap") {
    return <ChartConfigError message={t("errors.invalidConfiguration")} />;
  }

  // Specific message for degenerate configs; generic "no data" wouldn't help.
  if (degenerateReason !== null) {
    const messageKeyByReason: Record<HeatmapDegenerateReason, string> = {
      sameColumnAxes: "errors.heatmapSameColumnAxes",
      singleAxisValue: "errors.heatmapSingleAxisValue",
      flatZ: "errors.heatmapFlatZ",
      sparseGrid: "errors.heatmapSparseGrid",
      presenceCellLimit: "errors.heatmapPresenceCellLimit",
      presenceAxisLimit: "errors.heatmapPresenceAxisLimit",
    };
    return <ChartConfigError message={t(messageKeyByReason[degenerateReason])} />;
  }

  const xColumn = dataSources.find((ds) => ds.role === "x")?.columnName;
  const yColumn = dataSources.find((ds) => ds.role === "y")?.columnName;
  const zColumn = dataSources.find((ds) => ds.role === "z")?.columnName;

  const hasRows = rows.length > 0 && Boolean(xColumn) && Boolean(yColumn) && Boolean(zColumn);

  return (
    <ChartFrame
      visualization={visualization}
      experimentId={experimentId}
      isLoading={isLoading}
      isRefreshing={isRefreshing}
      error={error}
      hasRows={hasRows}
      truncation={truncation}
    >
      <div className="flex h-full w-full flex-col">
        <Heatmap data={series} config={chartConfig} />
      </div>
    </ChartFrame>
  );
}
