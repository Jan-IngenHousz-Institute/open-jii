import {
  READING_SERIES,
  READING_TIME,
  READING_VALUE,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentDataSourceConfig,
  ExperimentSeriesAxis,
  ExperimentSeriesTraceType,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type {
  CartesianColorAxis,
  CartesianSeries,
  FacetGridConfig,
} from "@repo/ui/components/charts/cartesian-chart";
import type { MarkerConfig } from "@repo/ui/components/charts/types";
import { defaultFacetColumns } from "@repo/ui/components/charts/utils";

import type { ChartFormConfig } from "../chart-config";
import { resolveColorMode } from "../colors/color-mode";
import { getCategoryColor, withAlpha } from "../colors/palettes";
import { aggregateAliasForSource } from "../data/aggregation";
import { coerceCell, toBucketKey } from "../data/cell-coercion";
import type { IndexedDataSource } from "../data/data-sources";
import { dataSourcesByRole, timedListsOf } from "../data/data-sources";
import { isEpochTime } from "../data/reading-time";
import { GROUP_MARKER_SYMBOLS } from "./marker-symbols";
import type { ReadingAxis } from "./reading-axis";
import { readingHover, readingX, resolveReadingAxis } from "./reading-axis";
import { canUseHorizontalBars, effectiveSeriesAxis, effectiveSeriesTraceType } from "./series-axis";
import { sitsOnOneSpot } from "./series-reduction";

export interface CartesianTransformOptions {
  defaultTraceType: ExperimentSeriesTraceType;
  /** Allow per-point continuous color (scatter / bubble). */
  supportsContinuousColor: boolean;
  /** Allow a `role: "size"` data source to drive bubble sizes. */
  supportsSize: boolean;
  /** The colour column's type, used to infer `colorMode`. */
  colorColumnType?: string;
  markerShapePerGroup?: boolean;
  /** The renderer resolves the scale before zoom. Without metadata, infer it from the rows. */
  readingAxis?: ReadingAxis | null;
}

export interface CartesianTransformResult {
  chartSeries: CartesianSeries[];
  subplots: FacetGridConfig | undefined;
  colorAxis?: CartesianColorAxis;
  /**
   * Whether X was synthesised from row index (no X column picked yet).
   * The renderer needs this to override `xAxisType` to `"linear"` so the
   * synthetic indices don't render against a date/category axis.
   */
  useIndexForX: boolean;
}

/**
 * Pure data transform for the shared cartesian renderer (line / scatter
 * / bar / area / bubble / spc / error-bar). Reads `dataSources` to
 * resolve role columns, walks `rows` to bucket / pivot per Y series,
 * facet cell, and (when categorical) color category, then emits the
 * `CartesianSeries[]` the wrapper consumes.
 *
 * Lives outside the renderer so the data-shaping code is testable in
 * isolation and the renderer is left to React orchestration only.
 */
export function transformCartesianData(
  rows: Record<string, unknown>[],
  dataSources: ExperimentDataSourceConfig[],
  chartConfig: ChartFormConfig,
  options: CartesianTransformOptions,
): CartesianTransformResult {
  const { defaultTraceType, supportsContinuousColor, supportsSize } = options;
  const xColumn = dataSourcesByRole(dataSources, "x")[0]?.source.columnName;
  const yEntries = dataSourcesByRole(dataSources, "y");
  const colorColumn = dataSourcesByRole(dataSources, "color")[0]?.source.columnName;
  const facetColumn = dataSourcesByRole(dataSources, "facet")[0]?.source.columnName;

  const { effectiveYEntries, useIndexForX } = resolveSeries(yEntries, xColumn);
  const horizontalBars =
    chartConfig.orientation === "h" && canUseHorizontalBars(effectiveYEntries, defaultTraceType);
  const axes = effectiveYEntries.map(({ source }, index) =>
    effectiveSeriesAxis(source.axis, index, Boolean(facetColumn), horizontalBars),
  );

  if (effectiveYEntries.length === 0) {
    return { chartSeries: [], subplots: undefined, useIndexForX };
  }

  const isContinuousColor =
    supportsContinuousColor &&
    Boolean(colorColumn) &&
    resolveColorMode(chartConfig.colorMode, options.colorColumnType) === "continuous";
  const isCategoricalColor = Boolean(colorColumn) && !isContinuousColor;
  const colorAxis = isContinuousColor ? buildColorAxis(chartConfig.marker) : undefined;

  // Each data source's row-key for reading values: when the source has
  // its own `aggregate`, the SQL projects it under a unique alias
  // (`aggregateAliasForSource`) so two series on the same column with
  // different aggregates land in separate columns. Without an aggregate
  // the source's column name is the row key directly.
  const hasTimedLists = dataSources.some((source) => source.timedList && source.columnName);
  const {
    readingAxis = resolveReadingAxis(
      rows,
      timedListsOf(dataSources),
      chartConfig.xAxisType,
      xColumn,
    ).axis,
  } = options;
  const seriesData = (rows: Record<string, unknown>[], source: ExperimentDataSourceConfig) => {
    if (!hasTimedLists) return { rows, config: chartConfig };
    const tag = source.timedList ? source.columnName : "";
    const ownRows = rows.filter((row) => row[READING_SERIES] === tag);
    if (!source.timedList || readingAxis !== "date") return { rows: ownRows, config: chartConfig };

    // A gap without an absolute time has no position and would defeat ordered reduction.
    const skipped = new Set<number>();
    const placed = ownRows.filter((row, index) => {
      const time = coerceCell(row[READING_TIME]);
      if (typeof time === "number" && isEpochTime(time)) return true;
      skipped.add(index);
      return false;
    });
    if (!skipped.size) return { rows: ownRows, config: chartConfig };

    // As in reduction, only slice settings that have one entry per point.
    const aligned = <T>(value: T): T =>
      Array.isArray(value) && value.length === ownRows.length
        ? (value.filter((_, index) => !skipped.has(index)) as T)
        : value;
    const config = { ...chartConfig, text: aligned(chartConfig.text) };
    if (config.error_x)
      config.error_x = { ...config.error_x, array: aligned(config.error_x.array) };
    if (config.error_y)
      config.error_y = { ...config.error_y, array: aligned(config.error_y.array) };
    const marker = config.marker;
    if (marker) {
      config.marker = {
        ...marker,
        color: aligned(marker.color),
        size: aligned(marker.size),
        opacity: aligned(marker.opacity),
        symbol: aligned(marker.symbol),
        line: marker.line && {
          ...marker.line,
          color: aligned(marker.line.color),
          width: aligned(marker.line.width),
        },
      };
    }
    return { rows: placed, config };
  };
  const seriesX = (rows: Record<string, unknown>[], source: ExperimentDataSourceConfig) => {
    if (readingAxis) {
      const key = source.timedList ? READING_TIME : xColumn;
      return rows.map((row) => (key ? readingX(row[key], !!source.timedList, readingAxis) : null));
    }
    return source.timedList
      ? buildXValues(rows, READING_TIME, false)
      : buildXValues(rows, xColumn, useIndexForX);
  };
  const rowKeyFor = (source: { columnName: string }, dsIndex: number): string => {
    if (dataSources[dsIndex].timedList) return READING_VALUE;
    const ds = dataSources[dsIndex];
    if (ds.aggregate) {
      return aggregateAliasForSource(ds.columnName, ds.aggregate, dsIndex);
    }
    return source.columnName;
  };

  const colorMap = chartConfig.colorMap;

  // Pre-compute size-encoding values once across ALL rows (not per
  // facet cell) so every cell shares the same `sizeref` and bubbles
  // stay comparable across cells.
  const sizeSource = dataSourcesByRole(dataSources, "size").at(0);
  const sizeRowKey = sizeSource ? rowKeyFor(sizeSource.source, sizeSource.index) : undefined;
  const sizeCtx =
    supportsSize && rows.length > 0 ? buildSizeContext(rows, sizeRowKey, chartConfig) : null;

  // Categorical color: compute the global category list across all
  // rows so each facet cell uses the same palette mapping. Without
  // this, "device A" might get green in cell 1 and orange in cell 2,
  // breaking the legend's promise that one category = one colour.
  const globalCategoryKeys: string[] = [];
  const globalCategoryLabels: (string | number | null)[] = [];
  if (isCategoricalColor && colorColumn) {
    const seen = new Set<string>();
    const pending: { key: string; label: string | number | null }[] = [];
    for (const row of rows) {
      const raw = row[colorColumn];
      const key = toBucketKey(raw);
      if (seen.has(key)) continue;
      seen.add(key);
      pending.push({ key, label: raw == null ? null : (raw as string | number) });
    }
    // Sort alphabetically so palette indices match the picker's swatch order.
    pending.sort((a, b) => a.key.localeCompare(b.key));
    for (const { key, label } of pending) {
      globalCategoryKeys.push(key);
      globalCategoryLabels.push(label);
    }
  }

  // Group rows by facet column. When unfaceted, single group keyed by
  // empty string holds all rows and the cell's axis IDs default to
  // Plotly's implicit "x" / "y" pair (no subplot routing).
  const facetGroups: { key: string; label: string; rows: Record<string, unknown>[] }[] = [];
  if (facetColumn) {
    const groupMap = new Map<string, Record<string, unknown>[]>();
    for (const row of rows) {
      const key = toBucketKey(row[facetColumn]);
      const bucket = groupMap.get(key);
      if (bucket) {
        bucket.push(row);
      } else {
        groupMap.set(key, [row]);
      }
    }
    for (const [key, groupRows] of groupMap) {
      facetGroups.push({ key, label: key === "" ? "(none)" : key, rows: groupRows });
    }
  } else {
    facetGroups.push({ key: "", label: "", rows });
  }

  // No facets → emit a single group. Faceted → one cell per group with
  // numbered axis IDs ("x", "x2", "x3", ...).
  const buildAxisIds = (
    cellIndex: number,
  ): { xaxisId: string | undefined; yaxisId: string | undefined } => {
    if (!facetColumn) {
      return { xaxisId: undefined, yaxisId: undefined };
    }
    const suffix = cellIndex === 0 ? "" : String(cellIndex + 1);
    return { xaxisId: `x${suffix}`, yaxisId: `y${suffix}` };
  };

  // Secondary-axis Y series in facet mode need their own overlay y-axis per
  // cell. The grid uses primary indices 1..N (y, y2, ..., yN); secondary
  // overlays live above that range (y[N+cell+1]) so they never collide.
  const totalCells = facetGroups.length;
  const hasSecondaryAxis = axes.includes("secondary");
  const secondaryYaxisIdFor = (cellIndex: number): string | undefined =>
    facetColumn && hasSecondaryAxis ? `y${totalCells + cellIndex + 1}` : undefined;

  // Pick the per-series fallback color from the chart-level `color` prop:
  // either a single value or one-per-series array.
  const pickFallbackColor = (seriesOrdinal: number): string | undefined =>
    Array.isArray(chartConfig.color) ? chartConfig.color[seriesOrdinal] : chartConfig.color;

  const buildCellSeries = (args: BuildSeriesArgs) =>
    readingHover(buildSeries(args), readingAxis, !!args.source.timedList);

  // Continuous color: one trace per Y series, per-point colorscale.
  const buildContinuousColorCellSeries = (
    cellRows: Record<string, unknown>[],
    xaxisId: string | undefined,
    yaxisId: string | undefined,
    showlegend: boolean | undefined,
  ): CartesianSeries[] => {
    if (!colorColumn) {
      return [];
    }
    return effectiveYEntries.map(({ source, index: dsIndex }, seriesOrdinal): CartesianSeries => {
      const yKey = rowKeyFor(source, dsIndex);
      const { rows: ownRows, config } = seriesData(cellRows, source);
      const ownX = seriesX(ownRows, source);
      const y = ownRows.map((row) => coerceCell(row[yKey]));
      const errorValues = readErrorValues(ownRows, source.errorColumn);
      const series = buildCellSeries({
        chartConfig: config,
        source,
        defaultTraceType,
        seriesOrdinal,
        horizontalBars,
        axis: axes[seriesOrdinal],
        fallbackColor: pickFallbackColor(seriesOrdinal),
        continuousColorValues: ownRows.map((row) => Number(row[colorColumn])),
        sizeContext: sizeCtx,
        name: source.alias ?? source.columnName,
        x: ownX,
        y,
        errorValues,
      });
      return { ...series, xaxisId, yaxisId, showlegend };
    });
  };

  // No color column: one trace per Y series.
  const buildPlainCellSeries = (
    cellRows: Record<string, unknown>[],
    xaxisId: string | undefined,
    yaxisId: string | undefined,
    showlegend: boolean | undefined,
  ): CartesianSeries[] => {
    return effectiveYEntries.map(({ source, index: dsIndex }, seriesOrdinal): CartesianSeries => {
      const yKey = rowKeyFor(source, dsIndex);
      const { rows: ownRows, config } = seriesData(cellRows, source);
      const ownX = seriesX(ownRows, source);
      const y = ownRows.map((row) => coerceCell(row[yKey]));
      const errorValues = readErrorValues(ownRows, source.errorColumn);
      const series = buildCellSeries({
        chartConfig: config,
        source,
        defaultTraceType,
        seriesOrdinal,
        horizontalBars,
        axis: axes[seriesOrdinal],
        fallbackColor: pickFallbackColor(seriesOrdinal),
        sizeContext: sizeCtx,
        name: source.alias ?? source.columnName,
        x: ownX,
        y,
        errorValues,
      });
      return { ...series, xaxisId, yaxisId, showlegend };
    });
  };

  // Categorical color split: bucket this cell's rows by the global category
  // list so colours map consistently across cells, then emit one trace per
  // (Y x category).
  const buildCategoricalColorCellSeries = (
    cellRows: Record<string, unknown>[],
    xaxisId: string | undefined,
    yaxisId: string | undefined,
    showlegend: boolean | undefined,
  ): CartesianSeries[] => {
    if (!colorColumn) {
      return [];
    }
    const cellByCategory = new Map<
      string,
      { rows: Record<string, unknown>[]; indices: number[] }
    >();
    for (let i = 0; i < cellRows.length; i++) {
      const key = toBucketKey(cellRows[i][colorColumn]);
      const bucket = cellByCategory.get(key);
      if (bucket) {
        bucket.rows.push(cellRows[i]);
        bucket.indices.push(i);
      } else {
        cellByCategory.set(key, { rows: [cellRows[i]], indices: [i] });
      }
    }

    // X and (when sized) per-category size context are shared across every
    // Y series; pre-compute once per category here so the (Y x category)
    // inner loop is just per-Y work (y values + errors).
    const xByCategory = new Map<string, ReturnType<typeof buildXValues>>();
    const sizeContextByCategory = sizeCtx?.values ? new Map<string, SizeContext>() : null;
    for (const [key, bucket] of cellByCategory) {
      xByCategory.set(key, buildXValues(bucket.rows, xColumn, useIndexForX));
      if (sizeContextByCategory && sizeCtx?.values) {
        const sizeValues = sizeCtx.values;
        const sliced = bucket.indices.map((idx) => sizeValues[idx]);
        sizeContextByCategory.set(key, { ...sizeCtx, values: sliced });
      }
    }

    // Stacked area pairs values by index, not by x. Share the x grid
    // across categories and zero-fill missing slots.
    const needsSharedXGrid =
      defaultTraceType === "area" &&
      chartConfig.stackMode !== undefined &&
      chartConfig.stackMode !== "none";
    const sharedX = needsSharedXGrid ? buildUnionXGrid(cellByCategory, xColumn) : null;

    return effectiveYEntries.flatMap(({ source, index: dsIndex }, seriesOrdinal) => {
      const baseName = source.alias ?? source.columnName;
      const yKey = rowKeyFor(source, dsIndex);
      return globalCategoryLabels.map((categoryValue, catIndex): CartesianSeries => {
        const key = globalCategoryKeys[catIndex];
        const { rows: groupRows, config } = seriesData(cellByCategory.get(key)?.rows ?? [], source);
        const categoryLabel = categoryValue == null ? "(none)" : String(categoryValue);
        const traceName =
          effectiveYEntries.length === 1 ? categoryLabel : `${baseName} — ${categoryLabel}`;
        const x = hasTimedLists
          ? seriesX(groupRows, source)
          : (sharedX ?? xByCategory.get(key) ?? []);
        const y = sharedX
          ? alignYToSharedX(groupRows, xColumn, yKey, sharedX)
          : groupRows.map((row: Record<string, unknown>) => coerceCell(row[yKey]));
        const errorValues = readErrorValues(groupRows, source.errorColumn);
        const sizeContextForGroup = sizeContextByCategory?.get(key) ?? sizeCtx;
        const series = buildCellSeries({
          chartConfig: config,
          source,
          defaultTraceType,
          seriesOrdinal,
          horizontalBars,
          axis: axes[seriesOrdinal],
          fallbackColor: getCategoryColor(
            catIndex + seriesOrdinal * globalCategoryLabels.length,
            colorMap,
            key,
            baseName,
          ),
          markerSymbol: options.markerShapePerGroup
            ? GROUP_MARKER_SYMBOLS[catIndex % GROUP_MARKER_SYMBOLS.length].value
            : undefined,
          sizeContext: sizeContextForGroup,
          // Group per (series x category) so each combo gets its own legend
          // entry and toggles together across facet cells. Keying on the
          // series alone collapsed every category into one legend row.
          legendgroup: effectiveYEntries.length > 1 ? traceName : undefined,
          name: traceName,
          x,
          y,
          errorValues,
        });
        return { ...series, xaxisId, yaxisId, showlegend };
      });
    });
  };

  const buildSeriesForCell = (
    cellRows: Record<string, unknown>[],
    cellIndex: number,
  ): CartesianSeries[] => {
    const { xaxisId, yaxisId } = buildAxisIds(cellIndex);
    const cellSeries =
      isContinuousColor && colorColumn
        ? buildContinuousColorCellSeries(
            cellRows,
            xaxisId,
            yaxisId,
            cellIndex === 0 ? undefined : false,
          )
        : !colorColumn
          ? buildPlainCellSeries(cellRows, xaxisId, yaxisId, undefined)
          : buildCategoricalColorCellSeries(cellRows, xaxisId, yaxisId, undefined);

    if (!facetColumn) return cellSeries;
    const secondaryYaxisId = secondaryYaxisIdFor(cellIndex);
    // The legend shows one entry for each series across all panels.
    return cellSeries.map((series, index) => ({
      ...series,
      yaxisId: series.axis === "secondary" ? secondaryYaxisId : yaxisId,
      legendgroup: `facet-series-${index}`,
    }));
  };

  const allSeries: CartesianSeries[] = [];
  for (let i = 0; i < facetGroups.length; i++) {
    allSeries.push(...buildSeriesForCell(facetGroups[i].rows, i));
  }

  // Show each (legendgroup ?? name) once -- from the first cell with data.
  const seenLegendKeys = new Set<string>();
  for (let i = 0; i < allSeries.length; i++) {
    const trace = allSeries[i];
    const hasData = trace.y.length > 0 && trace.y.some((v) => v !== null);
    const key = trace.legendgroup ?? trace.name ?? "";
    if (!hasData || seenLegendKeys.has(key)) {
      allSeries[i] = { ...trace, showlegend: false };
      continue;
    }
    seenLegendKeys.add(key);
  }

  // Plotly's stackgroup only works on linear/log axes; cumulate the y
  // values ourselves so date and category axes stack the same way.
  const stackedSeries = applyManualStacking(allSeries, chartConfig.stackMode);

  if (!facetColumn) {
    return { chartSeries: stackedSeries, subplots: undefined, colorAxis, useIndexForX };
  }

  // Build the grid spec. `facetColumns` overrides the auto default;
  // `rows` is computed from total cells / columns, ceiling.
  const requestedColumns = chartConfig.facetColumns;
  const cols =
    typeof requestedColumns === "number" && requestedColumns > 0
      ? Math.min(totalCells, Math.floor(requestedColumns))
      : defaultFacetColumns(totalCells);
  const gridRows = Math.ceil(totalCells / cols);
  const cells: FacetGridConfig["cells"] = facetGroups.map((group, i) => {
    const suffix = i === 0 ? "" : String(i + 1);
    return {
      title: group.label,
      xaxisId: `x${suffix}`,
      yaxisId: `y${suffix}`,
      secondaryYaxisId: hasSecondaryAxis ? `y${totalCells + i + 1}` : undefined,
    };
  });

  const subplotsConfig: FacetGridConfig = {
    rows: gridRows,
    columns: cols,
    cells,
    sharedX: chartConfig.facetSharedX !== false,
    sharedY: chartConfig.facetSharedY !== false,
    sharedXTitle: chartConfig.facetSharedXTitle !== false,
    sharedYTitle: chartConfig.facetSharedYTitle !== false,
    roworder: chartConfig.facetRowOrder === "bottom-to-top" ? "bottom to top" : "top to bottom",
  };

  return { chartSeries: stackedSeries, subplots: subplotsConfig, colorAxis, useIndexForX };
}

/** Cumulate y values per stackgroup so date/category x-axes stack the
 *  same way Plotly's stackgroup would on linear/log. Percent mode
 *  normalizes by the per-x total before cumulating. */
function applyManualStacking(
  series: CartesianSeries[],
  stackMode: ChartFormConfig["stackMode"],
): CartesianSeries[] {
  if (stackMode === undefined || stackMode === "none") return series;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < series.length; i++) {
    const trace = series[i];
    if (!trace.stackgroup) continue;
    const key = `${trace.yaxisId ?? "y"}:${trace.stackgroup}`;
    const list = groups.get(key) ?? [];
    list.push(i);
    groups.set(key, list);
  }
  if (groups.size === 0) return series;

  const result = [...series];
  for (const indices of groups.values()) {
    const first = result[indices[0]];
    const xLen = Array.isArray(first.y) ? first.y.length : 0;
    if (xLen === 0) continue;

    const totals = new Array<number>(xLen).fill(0);
    if (stackMode === "percent") {
      for (const idx of indices) {
        const trace = result[idx];
        for (let xi = 0; xi < xLen; xi++) {
          const v = Number(trace.y[xi]);
          if (Number.isFinite(v)) totals[xi] += v;
        }
      }
    }

    const cumulative = new Array<number>(xLen).fill(0);
    for (let pos = 0; pos < indices.length; pos++) {
      const idx = indices[pos];
      const trace = result[idx];
      const newY: number[] = [];
      for (let xi = 0; xi < xLen; xi++) {
        let v = Number(trace.y[xi]);
        if (!Number.isFinite(v)) v = 0;
        if (stackMode === "percent") {
          const total = totals[xi] ?? 0;
          v = total > 0 ? (v / total) * 100 : 0;
        }
        cumulative[xi] = (cumulative[xi] ?? 0) + v;
        newY.push(cumulative[xi] ?? 0);
      }
      // Bottom trace fills to y=0; the rest fill down to the trace below.
      const fill = pos === 0 ? "tozeroy" : "tonexty";
      result[idx] = { ...trace, y: newY, stackgroup: undefined, fill };
    }
  }
  return result;
}

interface SizeContext {
  values: number[] | undefined;
  fallbackSize: number;
  sizemode: "area" | "diameter";
  sizeref: number;
  sizemin: number;
}

interface BuildSeriesArgs {
  chartConfig: ChartFormConfig;
  source: {
    columnName: string;
    alias?: string;
    traceType?: ExperimentSeriesTraceType;
    timedList?: boolean;
  };
  errorValues?: number[];
  defaultTraceType: ExperimentSeriesTraceType;
  seriesOrdinal: number;
  horizontalBars: boolean;
  axis: ExperimentSeriesAxis;
  fallbackColor: string | undefined;
  markerSymbol?: string;
  continuousColorValues?: number[];
  sizeContext?: SizeContext | null;
  legendgroup?: string;
  name: string;
  x: (string | number | null)[];
  y: (string | number | null)[];
}

function resolveSeries(
  yEntries: IndexedDataSource[],
  xColumn: string | undefined,
): { effectiveYEntries: IndexedDataSource[]; useIndexForX: boolean } {
  return {
    effectiveYEntries: yEntries,
    useIndexForX:
      !xColumn &&
      yEntries.some(({ source }) => !source.timedList && (source.columnName || source.aggregate)),
  };
}

const LINE_MODES = new Set<CartesianSeries["mode"]>(["lines", "lines+markers", "none"]);
const SCATTER_MODES = new Set<CartesianSeries["mode"]>(["markers", "lines+markers", "none"]);

// Reconcile the user's chosen `mode` with what each trace type can render:
// line traces drop "markers"-only, scatter drops "lines"-only. Falls back
// to the type's natural default when the user's mode doesn't fit.
function resolveSeriesMode(
  traceType: ExperimentSeriesTraceType,
  rawMode: ChartFormConfig["mode"],
): CartesianSeries["mode"] | undefined {
  const userMode = typeof rawMode === "string" ? (rawMode as CartesianSeries["mode"]) : undefined;
  if (traceType === "line") {
    return userMode && LINE_MODES.has(userMode) ? userMode : "lines";
  }
  if (traceType === "scatter") {
    return userMode && SCATTER_MODES.has(userMode) ? userMode : "markers";
  }
  return undefined;
}

function buildXValues(
  rows: Record<string, unknown>[],
  xColumn: string | undefined,
  useIndexForX: boolean,
): (string | number | null)[] {
  if (useIndexForX || !xColumn) {
    return rows.map((_row, i) => i);
  }
  return rows.map((row) => coerceCell(row[xColumn]));
}

/** Union of x values across all category buckets, sorted ascending. Numeric
 *  if every value is numeric (ISO dates sort correctly lexically). */
function buildUnionXGrid(
  cellByCategory: Map<string, { rows: Record<string, unknown>[]; indices: number[] }>,
  xColumn: string | undefined,
): (string | number)[] {
  if (!xColumn) return [];
  const seen = new Map<string, string | number>();
  for (const { rows } of cellByCategory.values()) {
    for (const row of rows) {
      const xv = coerceCell(row[xColumn]);
      if (xv === null) continue;
      const key = String(xv);
      if (!seen.has(key)) seen.set(key, xv);
    }
  }
  const all = Array.from(seen.values());
  const allNumeric = all.every((v) => typeof v === "number");
  all.sort((a, b) =>
    allNumeric ? (a as number) - (b as number) : String(a).localeCompare(String(b)),
  );
  return all;
}

/** Map a category's rows onto the shared x grid, filling missing slots with
 *  `0` so stacked area traces line up. Treats absence as zero contribution
 *  to the stack, the typical stacked-area expectation. */
function alignYToSharedX(
  rows: Record<string, unknown>[],
  xColumn: string | undefined,
  yKey: string,
  sharedX: (string | number)[],
): (string | number | null)[] {
  if (!xColumn) {
    return sharedX.map((_, i) => coerceCell(rows[i]?.[yKey]) ?? 0);
  }
  const yByXKey = new Map<string, string | number | null>();
  for (const row of rows) {
    const xv = coerceCell(row[xColumn]);
    if (xv === null) continue;
    yByXKey.set(String(xv), coerceCell(row[yKey]));
  }
  return sharedX.map((xv) => yByXKey.get(String(xv)) ?? 0);
}

// Inverse of Plotly's `makeBubbleSizeFn`; pick `sizeref` so the largest
// point lands at `desiredMaxPx`.
function computeSizeref(maxValue: number, desiredMaxPx: number, sizemode: "area" | "diameter") {
  if (!Number.isFinite(maxValue) || maxValue <= 0 || desiredMaxPx <= 0) {
    return 1;
  }
  if (sizemode === "diameter") {
    return maxValue / desiredMaxPx;
  }
  return maxValue / (desiredMaxPx * desiredMaxPx);
}

// Derive the chart-wide sizing factors from the size column; when unset,
// `values` stays undefined and traces fall back to a uniform scalar size.
function buildSizeContext(
  rows: Record<string, unknown>[],
  sizeColumn: string | undefined,
  chartConfig: ChartFormConfig,
): SizeContext {
  const sizemode: "area" | "diameter" = chartConfig.sizemode === "diameter" ? "diameter" : "area";
  const desiredMaxPx = chartConfig.bubbleMaxSize ?? 40;
  const sizemin = chartConfig.bubbleMinSize ?? 4;
  if (!sizeColumn) {
    return { values: undefined, fallbackSize: desiredMaxPx, sizemode, sizeref: 1, sizemin };
  }
  const values = rows.map((row) => Number(row[sizeColumn]));
  // Explicit loop instead of `Math.max(...values.filter(...), 0)`: spread
  // blows the JS arg stack at ~10k+ elements.
  let sharedMax = 0;
  for (const v of values) {
    if (Number.isFinite(v) && v > sharedMax) {
      sharedMax = v;
    }
  }
  return {
    values,
    fallbackSize: desiredMaxPx,
    sizemode,
    sizeref: computeSizeref(sharedMax, desiredMaxPx, sizemode),
    sizemin,
  };
}

function toAreaMode(mode: ChartFormConfig["mode"]): CartesianSeries["mode"] {
  if (mode === "lines+markers" || mode === "none") {
    return mode;
  }
  return "lines";
}

function buildColorAxis(marker?: MarkerConfig): CartesianColorAxis {
  return {
    colorscale: marker?.colorscale,
    showscale: marker?.showscale === true,
    colorbar: { title: marker?.colorbar?.title, thickness: 15, len: 0.9 },
  };
}

// Overlay point colours and bubble sizes on the chart-level marker style.
function buildMarker({
  chartConfig,
  fallbackColor,
  markerSymbol,
  continuousColorValues,
  sizeContext,
}: {
  chartConfig: ChartFormConfig;
  fallbackColor: string | undefined;
  markerSymbol?: string;
  continuousColorValues?: number[];
  sizeContext?: SizeContext | null;
}): MarkerConfig {
  const markerBase = chartConfig.marker;
  return {
    color: continuousColorValues ?? markerBase?.color ?? fallbackColor,
    symbol: markerSymbol ?? markerBase?.symbol ?? "circle",
    opacity: markerBase?.opacity,
    line: markerBase?.line,
    size: sizeContext?.values ?? sizeContext?.fallbackSize ?? markerBase?.size,
  };
}

// Translate one Y source into a CartesianSeries; per-series `traceType` +
// `axis` overrides win, rest of the style comes from chart-level config.
function buildSeries({
  chartConfig,
  source,
  defaultTraceType,
  seriesOrdinal,
  horizontalBars,
  axis,
  fallbackColor,
  markerSymbol,
  continuousColorValues,
  sizeContext,
  legendgroup,
  name,
  x,
  y,
  errorValues,
}: BuildSeriesArgs): CartesianSeries {
  const errorY: CartesianSeries["error_y"] = errorValues
    ? {
        type: "data",
        array: errorValues,
        visible: true,
        thickness: chartConfig.errorBarThickness ?? 1.5,
        width: chartConfig.errorBarCapWidth ?? 4,
        color: fallbackColor,
      }
    : chartConfig.error_y;
  const traceType = effectiveSeriesTraceType(source.traceType, seriesOrdinal, defaultTraceType);
  const orientation = traceType === "bar" ? (horizontalBars ? "h" : "v") : undefined;
  const isScatter = traceType === "scatter";
  const chosenMode =
    traceType === "area"
      ? toAreaMode(chartConfig.mode)
      : resolveSeriesMode(traceType, chartConfig.mode);
  const stackMode = chartConfig.stackMode ?? "none";
  const isStackedArea = traceType === "area" && stackMode !== "none";
  // A line whose points all sit on one spot strokes nothing, so it is drawn as a marker.
  // Stacking plots an empty reading at zero, so a stacked area is marked only when it has one row.
  const isOneSpot = isStackedArea ? y.length === 1 : sitsOnOneSpot(x, y);
  const seriesMode = isOneSpot && chosenMode === "lines" ? "lines+markers" : chosenMode;
  const markerStyle = chartConfig.marker;
  let marker = isScatter
    ? buildMarker({ chartConfig, fallbackColor, markerSymbol, continuousColorValues, sizeContext })
    : continuousColorValues && markerStyle
      ? { ...markerStyle, colorscale: undefined, showscale: false, colorbar: undefined }
      : markerStyle;
  if (!isScatter && markerSymbol !== undefined && seriesMode === "lines+markers") {
    marker = { ...marker, symbol: markerSymbol };
  }

  if (traceType === "area") {
    // Per-axis so primary and secondary stack independently.
    const stackgroup = stackMode === "none" ? undefined : `stack-${axis}`;
    const groupnorm = stackMode === "percent" ? "percent" : "";
    const fillOpacity = chartConfig.fillOpacity ?? 0.4;
    return {
      traceType,
      axis,
      x,
      y,
      name,
      legendgroup,
      color: fallbackColor,
      fill: stackgroup ? undefined : "tozeroy",
      fillcolor: withAlpha(fallbackColor, fillOpacity),
      line: chartConfig.line,
      marker,
      mode: seriesMode,
      connectgaps: chartConfig.connectgaps,
      stackgroup,
      groupnorm: stackgroup ? groupnorm : undefined,
      opacity: 1,
      text: chartConfig.text,
      textposition: chartConfig.textposition,
      textfont: chartConfig.textfont,
      error_x: chartConfig.error_x,
      error_y: errorY,
    };
  }

  return {
    traceType,
    axis,
    orientation,
    x,
    y,
    name,
    legendgroup,
    color: fallbackColor,
    mode: seriesMode,
    line: chartConfig.line,
    marker,
    fill: chartConfig.fill,
    fillcolor: chartConfig.fillcolor,
    connectgaps: chartConfig.connectgaps,
    sizemode: isScatter ? sizeContext?.sizemode : undefined,
    sizeref: isScatter ? sizeContext?.sizeref : undefined,
    sizemin: isScatter ? sizeContext?.sizemin : undefined,
    text: chartConfig.text,
    textposition: chartConfig.textposition,
    textfont: chartConfig.textfont,
    error_x: chartConfig.error_x,
    error_y: errorY,
  };
}

// Length-aligned with y: a null/non-numeric cell coerces to 0 (no visible bar).
function readErrorValues(
  rows: Record<string, unknown>[],
  errorColumn: string | undefined,
): number[] | undefined {
  if (!errorColumn) {
    return undefined;
  }
  return rows.map((row) => {
    const v = row[errorColumn];
    return typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0;
  });
}
