"use client";

import { CartesianChart } from "@/components/charts/cartesian-chart";
import { useColumnMetadata } from "@/hooks/experiment/useColumnMetadata/useColumnMetadata";
import { useTableRowCounts } from "@/hooks/experiment/useTableRowCounts/useTableRowCounts";
import { useCallback, useMemo, useState } from "react";

import { READING_SERIES } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentSeriesTraceType } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { supportsSlopedReferenceLines } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { useTranslation } from "@repo/i18n";
import type { CartesianSeries } from "@repo/ui/components/charts/cartesian-chart";
import type { PlotlyChartConfig, ReferenceLineSpec } from "@repo/ui/components/charts/types";

import { useChartAxisPreviewPublisher } from "../../workspace/context/chart-axis-preview-context";
import { narrowChartConfig, xAxisWithoutColumn } from "../chart-config";
import { ChartConfigError, ChartFrame } from "../chart-frame";
import type { ChartResolution } from "../chart-resolution-notice";
import { readColumnsOf, timedListsOf } from "../data/data-sources";
import { useAxisRanges } from "../hooks/use-axis-ranges";
import { useChartData } from "../hooks/use-chart-data";
import { useZoomRead } from "../hooks/use-zoom-read";
import type { ChartRendererProps } from "../types";
import { transformCartesianData, usesRowIndex } from "./cartesian-transform";
import { resolveReadingAxis } from "./reading-axis";
import type { AxisRanges } from "./relayout-ranges";
import { axisPosition, reduceSeries } from "./series-reduction";
import type { AxisRange } from "./series-reduction";
import { drawsFromBuckets, xScaleOf, zoomReadPlanOf } from "./zoom-read-plan";
import type { ZoomReadPlan } from "./zoom-read-plan";

interface CartesianRendererProps extends ChartRendererProps {
  defaultTraceType: ExperimentSeriesTraceType;
  supportsContinuousColor?: boolean;
  supportsSize?: boolean;
}

// Above this many markers or error bars SVG starts to jank and WebGL earns its context.
const WEBGL_POINT_MARK_THRESHOLD = 5000;

const NO_ROWS: Record<string, unknown>[] = [];

const NO_ZOOM_READ: ZoomReadPlan = {
  xColumn: "",
  scale: "number",
  yColumns: [],
  splitColumns: [],
  readColumns: [],
};

export function CartesianRenderer({
  visualization,
  experimentId,
  data: providedData,
  defaultTraceType,
  supportsContinuousColor = false,
  supportsSize = false,
}: CartesianRendererProps) {
  const { t } = useTranslation("experimentVisualizations");
  const dataSources = visualization.dataConfig.dataSources;
  const xColumn = dataSources.find((ds) => ds.role === "x")?.columnName;

  const colorColumn = dataSources.find((ds) => ds.role === "color")?.columnName;
  const tableName = visualization.dataConfig.tableName;
  const { columns, isLoading: isColumnsLoading } = useColumnMetadata(
    experimentId,
    tableName,
    visualization.dataConfig.join,
  );
  const colorColumnType = columns.find((c) => c.name === colorColumn)?.type_text;
  const xColumnType = columns.find((c) => c.name === xColumn)?.type_text;

  const rowCountOf = useTableRowCounts(experimentId);

  const chartConfig = narrowChartConfig(visualization);
  const markerShapePerGroup =
    visualization.chartType === "scatter" && chartConfig.markerShapePerGroup === true;
  const supportsSloped = supportsSlopedReferenceLines(visualization.chartType);
  const publishAxisTypes = useChartAxisPreviewPublisher();

  const [isShowingAll, setIsShowingAll] = useState(false);
  const toggleShowingAll = useCallback(() => setIsShowingAll((showing) => !showing), []);

  // A long series is drawn from buckets of the whole table, decided from the table's row count
  // before any rows are read; until that count and the x column's type are in, nothing is read.
  const bucketDecision =
    providedData === undefined ? drawsFromBuckets(visualization, rowCountOf?.(tableName)) : false;
  const isBucketCandidate = bucketDecision === true && !isShowingAll;
  const isAwaitingDecision =
    bucketDecision === undefined || (isBucketCandidate && isColumnsLoading);
  // Buckets name their scale from the x column's type; a categorical x is read whole instead.
  const isBucketPath = isBucketCandidate && xScaleOf(xColumnType, [], xColumn) !== undefined;

  const chartData = useChartData(visualization, experimentId, providedData, {
    orderBy: xColumn,
    enabled: !isAwaitingDecision && !isBucketPath,
  });
  const { rows, isRefreshing, truncation, filters } = chartData;

  const lists = useMemo(() => timedListsOf(dataSources), [dataSources]);
  const onlyTimedLists = lists?.includeRows === false;
  // Never send a provisional mix of numeric and date X values while metadata is in flight.
  const awaitingXType = !!lists?.includeRows && !!xColumn && isColumnsLoading;
  const readingScale = useMemo(
    () =>
      awaitingXType
        ? { axis: null }
        : resolveReadingAxis(rows, lists, chartConfig.xAxisType, xColumn, xColumnType),
    [rows, lists, awaitingXType, xColumn, xColumnType, chartConfig.xAxisType],
  );
  const { axis: readingAxis, needsTimestamp } = readingScale;
  const useIndexForX = usesRowIndex(dataSources, xColumn);
  const xAxisType =
    readingAxis === "mixed" || useIndexForX ? "linear" : (readingAxis ?? chartConfig.xAxisType);
  const baseRevision = `${visualization.id}:${xColumn ?? ""}:${xAxisType ?? ""}`;
  // Plotly and local reduction must discard the same zoom, including on a cached preview change.
  // Log ranges are exponents, so a zoom never outlives a switch of the scale.
  const revision = lists
    ? JSON.stringify([baseRevision, readingAxis, onlyTimedLists, useIndexForX])
    : baseRevision;
  const { ranges, onRelayout } = useAxisRanges(chartConfig.facetSharedX !== false, revision);

  // A full read that came back truncated is drawn from buckets as well.
  const zoomReadPlan = useMemo(
    () =>
      zoomReadPlanOf(
        visualization.dataConfig,
        chartConfig,
        defaultTraceType,
        xScaleOf(xColumnType, rows, xColumn),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the plan reads only these of the config.
    [
      visualization.dataConfig,
      chartConfig.stackMode,
      chartConfig.facetSharedX,
      defaultTraceType,
      xColumnType,
      xColumn,
      rows,
    ],
  );
  const isZoomReadable =
    zoomReadPlan !== undefined && !isShowingAll && (isBucketPath || truncation !== undefined);
  const zoomRead = useZoomRead({
    ...(zoomReadPlan ?? NO_ZOOM_READ),
    experimentId,
    tableName,
    filters,
    // Bucketed facets share their x, whose one range follows a zoom in any cell.
    window: ranges.x,
    enabled: isZoomReadable,
  });
  // The bucket path never runs the chart's own read, whose disabled query can still hand back an
  // earlier filter's rows as its placeholder.
  const ownRows = isBucketPath ? NO_ROWS : rows;
  const drawnRows = isZoomReadable && zoomRead.rows ? zoomRead.rows : ownRows;

  const isLoading =
    awaitingXType ||
    isAwaitingDecision ||
    (isBucketPath
      ? zoomRead.rows === undefined && !zoomRead.error && !zoomRead.hasNoRange
      : chartData.isLoading);
  // An older server may ignore timedLists and return the unexpanded table.
  const unexpanded =
    !!lists && rows.length > 0 && !rows.some((row) => typeof row[READING_SERIES] === "string");
  const error = isBucketPath ? zoomRead.error : (chartData.error ?? unexpanded);

  // KEEP IN SYNC with field reads in `transformCartesianData` and its helpers.
  // Re-derive: `grep -oE 'chartConfig\\.[a-zA-Z_]+' cartesian-transform.ts | sort -u`.
  const { chartSeries, subplots, colorAxis } = useMemo(() => {
    return transformCartesianData(drawnRows, dataSources, chartConfig, {
      defaultTraceType,
      supportsContinuousColor,
      supportsSize,
      colorColumnType,
      markerShapePerGroup,
      readingScale,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- leaf-listed; see KEEP IN SYNC comment.
  }, [
    drawnRows,
    readingScale,
    dataSources,
    defaultTraceType,
    supportsContinuousColor,
    supportsSize,
    colorColumnType,
    markerShapePerGroup,
    chartConfig.bubbleMaxSize,
    chartConfig.bubbleMinSize,
    chartConfig.color,
    chartConfig.colorMap,
    chartConfig.colorMode,
    chartConfig.connectgaps,
    chartConfig.errorBarCapWidth,
    chartConfig.errorBarThickness,
    chartConfig.error_x,
    chartConfig.error_y,
    chartConfig.facetColumns,
    chartConfig.facetRowOrder,
    chartConfig.facetSharedX,
    chartConfig.facetSharedXTitle,
    chartConfig.facetSharedY,
    chartConfig.facetSharedYTitle,
    chartConfig.fill,
    chartConfig.fillOpacity,
    chartConfig.fillcolor,
    chartConfig.line,
    chartConfig.marker,
    chartConfig.mode,
    chartConfig.orientation,
    chartConfig.sizemode,
    chartConfig.stackMode,
    chartConfig.text,
    chartConfig.textfont,
    chartConfig.textposition,
  ]);

  const positions = useMemo(
    () => chartSeries.map((series) => series.x.map(axisPosition)),
    [chartSeries],
  );
  const isSharedX = subplots?.sharedX === true;
  const reduction = useMemo(() => {
    if (isShowingAll) return { series: chartSeries, isReduced: false };
    return reduceSeries(chartSeries, positions, (series) =>
      rangeFor(series, ranges, isSharedX, xAxisType),
    );
  }, [chartSeries, positions, ranges, isSharedX, isShowingAll, xAxisType]);

  const isDrawingZoomRead = isZoomReadable && zoomRead.rows !== undefined;
  const resolution: ChartResolution = {
    isReduced: reduction.isReduced || (isDrawingZoomRead && zoomRead.isBucketed),
    isShowingAll,
    total: isDrawingZoomRead ? (zoomRead.total ?? rows.length) : rows.length,
    isPartial: isDrawingZoomRead && zoomRead.isPartial,
    onToggle: toggleShowingAll,
  };

  // Each gl chart holds scarce browser contexts, so only charts drawing many
  // markers or error bars earn them: SVG makes an element for each, but a line
  // is one path however long it is. Nothing in the UI sets `useWebGL` and every
  // chart type's defaults store `false`, so only an explicit `true` counts as a choice.
  const pointMarkCount = reduction.series.reduce(
    (sum, s) => sum + (drawsPointMarks(s) ? s.y.length : 0),
    0,
  );
  const isLargeChart = pointMarkCount > WEBGL_POINT_MARK_THRESHOLD;

  // Keep the shared X defaults in the form for when an ordinary series returns.
  const effectiveConfig: PlotlyChartConfig = useMemo(
    () => ({
      ...chartConfig,
      ...(onlyTimedLists ? xAxisWithoutColumn(chartConfig, xColumn, xColumnType) : {}),
      xAxisType,
      useWebGL: chartConfig.useWebGL === true || isLargeChart,
      referenceLines: chartConfig.referenceLines?.flatMap<ReferenceLineSpec>((line) => {
        if (line.axis === "sloped" && !supportsSloped) return [];
        if (readingAxis !== "date" || line.axis !== "x") return [line];
        if (!Number.isFinite(line.value)) return [];
        const date = new Date(line.value);
        return Number.isFinite(date.getTime())
          ? [{ ...line, axis: "x", value: date.toISOString() }]
          : [];
      }),
    }),
    [
      chartConfig,
      readingAxis,
      onlyTimedLists,
      xColumn,
      xColumnType,
      xAxisType,
      isLargeChart,
      supportsSloped,
    ],
  );

  // Until the table's columns are in, every configured column would read as missing. The column
  // list is cached apart from the read and can lag it, so it only explains a read that failed.
  const hasColumns = columns.length > 0;
  const isReadFailed = Boolean(error);
  const missingColumn =
    hasColumns && isReadFailed
      ? readColumnsOf(dataSources).find((name) => !columns.some((column) => column.name === name))
      : undefined;
  if (missingColumn !== undefined) {
    return <ChartConfigError message={t("errors.missingColumn", { column: missingColumn })} />;
  }

  return (
    <ChartFrame
      visualization={visualization}
      experimentId={experimentId}
      isLoading={isLoading}
      isRefreshing={isRefreshing}
      error={error}
      hasRows={drawnRows.length > 0}
      truncation={isDrawingZoomRead ? zoomRead.truncation : truncation}
      resolution={resolution}
      notice={
        needsTimestamp
          ? t("workspace.charts.readingNeedsTimestamp")
          : readingAxis === "mixed"
            ? t("workspace.charts.readingMixedTimes")
            : undefined
      }
    >
      <div className="flex h-full w-full flex-col">
        <CartesianChart
          data={reduction.series}
          config={effectiveConfig}
          subplots={subplots}
          colorAxis={colorAxis}
          uirevision={revision}
          onRelayout={onRelayout}
          onPrimaryAxisTypes={supportsSloped ? publishAxisTypes : undefined}
        />
      </div>
    </ChartFrame>
  );
}

/**
 * Whether a series draws a mark per point that WebGL would spare: markers, which scatter series draw
 * unless told otherwise and lines only when asked, or error bars. Bars are never drawn on WebGL.
 */
function drawsPointMarks(series: CartesianSeries): boolean {
  if (series.traceType === "bar") {
    return false;
  }
  const mode = series.mode ?? (series.traceType === "scatter" ? "markers" : "lines");
  const hasErrorBars = [series.error_x, series.error_y].some(
    (bar) => bar !== undefined && bar.visible !== false,
  );
  return mode.includes("markers") || hasErrorBars;
}

/** A series follows its own axis's zoom, or on a grid sharing its x axis, any cell's. */
function rangeFor(
  series: CartesianSeries,
  ranges: AxisRanges,
  isSharedX: boolean,
  xAxisType: PlotlyChartConfig["xAxisType"],
): AxisRange | undefined {
  const own = ranges[series.xaxisId ?? "x"];
  const range = own ?? (isSharedX ? Object.values(ranges)[0] : undefined);
  // Plotly reports log ranges as exponents. Local reduction compares them with raw X values.
  return range && xAxisType === "log" ? [10 ** range[0], 10 ** range[1]] : range;
}
