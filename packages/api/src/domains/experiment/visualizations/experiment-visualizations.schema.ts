import { z } from "zod";

import {
  aggregateKind,
  MAX_TIMED_LIST_COLUMNS,
  hasRowWindowGroupingConflict,
  ORDER_COLUMN_REQUIRED_MESSAGE,
  ORDER_COLUMN_FORBIDDEN_MESSAGE,
  PARTITION_COLUMN_FORBIDDEN_MESSAGE,
  takesWindow,
  ROW_WINDOW_GROUPING_MESSAGE,
  zExperimentAggregationFunction,
  zExperimentDataAggregation,
  zExperimentDataFilter,
  zExperimentDataJoin,
  zExperimentDataStoredFilter,
  zExperimentWindowColumn,
} from "../data/experiment-data.schema.ts";

// Chart family enum
export const zExperimentChartFamily = z.enum(["basic", "scientific", "3d", "statistical"]);

// Chart type enum (matches database enum)
export const zExperimentChartType = z.enum([
  "line",
  "scatter",
  "bar",
  "pie",
  "area",
  "dot-plot",
  "bubble",
  "lollipop",
  // Statistical charts
  "box-plot",
  "histogram",
  "violin-plot",
  "density-plot",
  "ridge-plot",
  "histogram-2d",
  "density-plot-2d",
  "spc-control-chart",
  // Scientific charts (for future expansion)
  "heatmap",
  "contour",
  "carpet",
  "ternary",
  "parallel-coordinates",
  "wind-rose",
  "radar",
  "polar",
  "correlation-matrix",
  "alluvial",
  "trace",
]);

export function supportsSlopedReferenceLines(chartType: ExperimentChartType): boolean {
  return (
    chartType === "scatter" ||
    chartType === "line" ||
    chartType === "bubble" ||
    chartType === "area"
  );
}

// Roles a data source can play in a chart. The role contract per chart type
// lives in `@repo/api/domains/experiment/visualizations/experiment-visualization-role-rules`
// and decides which of these are required, optional, single, or many.
export const zExperimentRole = z.enum([
  // Cartesian axes
  "x",
  "y",
  "z",
  // Visual encodings
  "color",
  "size",
  // Categorical (pie, donut)
  "labels",
  "values",
  // Sample times for a trace
  "times",
  // Network / sankey
  "source",
  "target",
  "value",
  // Geographic
  "lat",
  "lon",
  // Statistical grouping
  "groupBy",
  // Small-multiples / faceting. The picked column splits rows into one
  // subplot per unique value. Distinct from `groupBy` (SQL grouping) and
  // `color` (per-trace visual encoding); `facet` only affects layout.
  "facet",
]);

// Visual encoding override for a single series. Independent of the chart
// type's default trace shape, so a "line" chart can host a bar series and
// vice versa. Limited to the four cartesian shapes that compose cleanly on
// shared axes; lollipop/dot-plot/pie remain whole-chart types.
export const zExperimentSeriesTraceType = z.enum(["line", "bar", "scatter", "area"]);

// Keep the original wire values for charts saved before numbered axes.
export const zExperimentSeriesAxis = z.enum(["primary", "secondary", "y3", "y4", "y5", "y6"]);

// Data source configuration schema. tableName and columnName allow empty
// strings so a freshly-created visualization can persist in a draft state
// until the user picks a table and columns in the editor.
export const zExperimentDataSourceConfig = z.object({
  tableName: z.string(),
  columnName: z.string(),
  role: zExperimentRole,
  // Optional series name for multiple series with same role
  seriesName: z.string().optional(),
  // Optional alias for display
  alias: z.string().optional(),
  // Per-series visual override. Unset = use the chart type's default trace
  // shape. Only meaningful on Y-role entries today; the field is kept on
  // the base schema so downstream tooling doesn't have to special-case
  // role to read it.
  traceType: zExperimentSeriesTraceType.optional(),
  // Per-series axis assignment. Unset = primary. Only meaningful on Y-role
  // entries; X/color/size/etc. ignore it.
  axis: zExperimentSeriesAxis.optional(),
  // Per-series aggregate function. The wire format keeps
  // `dataConfig.aggregation.functions[]` as the SQL-builder input, but the
  // form treats this field as the source of truth: at save time `functions[]`
  // is rebuilt from the per-source values with unique aliases, so two series
  // on the same column can carry different aggregates.
  aggregate: zExperimentAggregationFunction.optional(),
  partitionColumn: zExperimentWindowColumn,
  orderColumn: zExperimentWindowColumn,
  // Per-series error-bar column. When set, the renderer reads this column's
  // value alongside `columnName` and emits error bars on each point. Only
  // consumed by the error-bar chart today; other chart types ignore it.
  errorColumn: z.string().optional(),
  timedList: z.literal(true).optional(),
});

// Axis configuration schema
export const zExperimentAxisConfig = z.object({
  // Data source for this axis
  dataSource: zExperimentDataSourceConfig,
  // Axis type/scale
  type: z.enum(["linear", "log", "date", "category"]).default("linear"),
  // Axis title (optional, defaults to column name or alias)
  title: z.string().optional(),
  // For multi-axis charts (left/right y-axis)
  side: z.enum(["left", "right"]).optional(),
  // Color for this data series
  color: z.string().optional(),
});

// Shared chart display options
export const zExperimentChartDisplayOptions = z
  .object({
    title: z.string().optional(),
    showLegend: z.boolean().default(true),
    legendPosition: z.enum(["top", "bottom", "left", "right"]).default("right"),
    colorScheme: z.enum(["default", "pastel", "dark", "colorblind"]).default("default"),
    interactive: z.boolean().default(true), // Whether chart allows zoom/pan
  })
  .optional();

// Generic chart config - allows any props to be passed to chart components
export const zExperimentChartConfig = z.record(z.string(), z.unknown()).optional();

const zSlopedReferenceLineCoefficients = z.object({
  slope: z.number().finite(),
  intercept: z.number().finite(),
});

export function isSlopedReferenceLine(line: unknown): line is { axis: "sloped" } {
  return typeof line === "object" && line !== null && "axis" in line && line.axis === "sloped";
}

// Keep older stored configs readable so the editor can repair incomplete lines.
const zExperimentChartConfigForWrite = zExperimentChartConfig.superRefine((config, ctx) => {
  const lines = config?.referenceLines;
  if (!Array.isArray(lines)) return;

  lines.forEach((line: unknown, index) => {
    if (!isSlopedReferenceLine(line)) return;
    const result = zSlopedReferenceLineCoefficients.safeParse(line);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ ...issue, path: ["referenceLines", index, ...issue.path] });
      }
    }
  });
});

export const UNSUPPORTED_SLOPED_REFERENCE_LINE_MESSAGE =
  "This chart type does not support sloped reference lines.";

export function unsupportedSlopedReferenceLineIndexes(
  chartType: ExperimentChartType,
  config: ExperimentChartConfig,
): number[] {
  const lines = config?.referenceLines;
  if (supportsSlopedReferenceLines(chartType) || !Array.isArray(lines)) return [];
  return lines.flatMap((line: unknown, index) => (isSlopedReferenceLine(line) ? [index] : []));
}

function validateChartWrite(
  body: {
    chartType: ExperimentChartType;
    config?: ExperimentChartConfig;
    dataConfig: ExperimentChartDataConfig;
  },
  ctx: z.RefinementCtx,
): void {
  if (
    body.chartType !== "line" &&
    body.chartType !== "scatter" &&
    body.dataConfig.dataSources.some((source) => source.timedList)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["dataConfig", "dataSources"],
      message: "Timed list series require a line or scatter chart.",
    });
  }
  const timedColumns = new Set(
    body.dataConfig.dataSources
      .filter((source) => source.timedList && source.columnName)
      .map((source) => source.columnName),
  );
  if (timedColumns.size > MAX_TIMED_LIST_COLUMNS) {
    ctx.addIssue({
      code: "custom",
      path: ["dataConfig", "dataSources"],
      message: `Choose at most ${MAX_TIMED_LIST_COLUMNS} distinct timed list columns.`,
    });
  }
  for (const index of unsupportedSlopedReferenceLineIndexes(body.chartType, body.config)) {
    ctx.addIssue({
      code: "custom",
      path: ["config", "referenceLines", index, "axis"],
      message: UNSUPPORTED_SLOPED_REFERENCE_LINE_MESSAGE,
    });
  }
}

// Data configuration schema for visualization data sources. tableName allows
// empty strings to match the draft state of zExperimentDataSourceConfig.
// Reads take it as a chart was saved; zExperimentChartDataConfigForWrite holds the rules a save meets.
export const zExperimentChartDataConfig = z.object({
  tableName: z.string(),
  join: zExperimentDataJoin.optional(),
  dataSources: z.array(zExperimentDataSourceConfig).min(1),
  // Optional filtering: applied as a WHERE clause when the chart is rendered.
  filters: z.array(zExperimentDataStoredFilter).optional(),
  // Optional aggregation: when present the rendered rows are aggregated.
  aggregation: zExperimentDataAggregation.optional(),
});

export const zExperimentChartDataConfigForWrite = zExperimentChartDataConfig
  .extend({ filters: z.array(zExperimentDataFilter).optional() })
  .superRefine((config, ctx) => {
    const hasTimedLists = config.dataSources.some((source) => source.timedList);
    if (
      hasTimedLists &&
      ((config.aggregation?.functions?.length ?? 0) > 0 ||
        (config.aggregation?.groupBy?.length ?? 0) > 0 ||
        config.dataSources.some((source) => source.aggregate))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["aggregation"],
        message: "Timed list series require unaggregated rows.",
      });
    }
    config.dataSources.forEach((source, index) => {
      if (source.timedList && source.role !== "y")
        ctx.addIssue({
          code: "custom",
          path: ["dataSources", index, "timedList"],
          message: "Timed lists are Y series.",
        });
    });
    const functions = [
      ...(config.aggregation?.functions?.map((item) => item.function) ?? []),
      ...config.dataSources.flatMap((source) => (source.aggregate ? [source.aggregate] : [])),
    ];
    const mixed = hasRowWindowGroupingConflict(
      functions,
      (config.aggregation?.groupBy?.length ?? 0) > 0,
    );

    if (
      mixed &&
      !config.dataSources.some(
        (source) => source.aggregate && aggregateKind(source.aggregate) === "rowWindow",
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["aggregation"],
        message: ROW_WINDOW_GROUPING_MESSAGE,
      });
    }

    config.dataSources.forEach((source, index) => {
      const issue = (field: string, message: string) =>
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["dataSources", index, field],
          message,
        });
      if (source.aggregate && takesWindow(source.aggregate)) {
        if (!source.orderColumn?.trim()) {
          issue("orderColumn", ORDER_COLUMN_REQUIRED_MESSAGE);
        }
      } else if (source.orderColumn !== undefined) {
        issue("orderColumn", ORDER_COLUMN_FORBIDDEN_MESSAGE);
      }
      if (
        source.partitionColumn !== undefined &&
        (!source.aggregate || aggregateKind(source.aggregate) !== "rowWindow")
      ) {
        issue("partitionColumn", PARTITION_COLUMN_FORBIDDEN_MESSAGE);
      }
      if (mixed && source.aggregate && aggregateKind(source.aggregate) === "rowWindow") {
        issue("aggregate", ROW_WINDOW_GROUPING_MESSAGE);
      }
    });
  });

// Base visualization schema
export const zExperimentVisualization = z.object({
  id: z.string().guid(),
  name: z.string().min(1).max(255),
  description: z.string().nullable(),
  experimentId: z.string().guid(),
  chartFamily: zExperimentChartFamily,
  chartType: zExperimentChartType,
  config: zExperimentChartConfig,
  dataConfig: zExperimentChartDataConfig,
  createdBy: z.string().guid(),
  createdByName: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const zExperimentVisualizationList = z.array(zExperimentVisualization);

// Create visualization request
export const zCreateExperimentVisualizationBody = z
  .object({
    name: z.string().min(1).max(255),
    description: z.string().optional(),
    chartFamily: zExperimentChartFamily,
    chartType: zExperimentChartType,
    config: zExperimentChartConfigForWrite,
    dataConfig: zExperimentChartDataConfigForWrite,
  })
  .superRefine(validateChartWrite);

// Update visualization request
export const zUpdateExperimentVisualizationBody = z
  .object({
    name: z.string().min(1).max(255),
    description: z.string().optional(),
    chartFamily: zExperimentChartFamily,
    chartType: zExperimentChartType,
    config: zExperimentChartConfigForWrite,
    dataConfig: zExperimentChartDataConfigForWrite,
  })
  .superRefine(validateChartWrite);

// List visualizations query parameters
export const zListExperimentVisualizationsQuery = z.object({
  chartFamily: zExperimentChartFamily.optional(),
  limit: z.coerce.number().int().positive().max(100).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});

// Path parameters for visualizations
export const zExperimentVisualizationPathParam = z.object({
  id: z.string().guid().describe("ID of the experiment"),
  visualizationId: z.string().guid().describe("ID of the visualization"),
});

// Visualization responses
export const zCreateExperimentVisualizationResponse = zExperimentVisualization;
export const zUpdateExperimentVisualizationResponse = zExperimentVisualization;

export type ExperimentChartFamily = z.infer<typeof zExperimentChartFamily>;
export type ExperimentChartType = z.infer<typeof zExperimentChartType>;
export type ExperimentRole = z.infer<typeof zExperimentRole>;
export type ExperimentSeriesTraceType = z.infer<typeof zExperimentSeriesTraceType>;
export type ExperimentSeriesAxis = z.infer<typeof zExperimentSeriesAxis>;
export type ExperimentDataSourceConfig = z.infer<typeof zExperimentDataSourceConfig>;
export type ExperimentAxisConfig = z.infer<typeof zExperimentAxisConfig>;
export type ExperimentChartConfig = z.infer<typeof zExperimentChartConfig>;
export type ExperimentChartDataConfig = z.infer<typeof zExperimentChartDataConfig>;
export type ExperimentVisualization = z.infer<typeof zExperimentVisualization>;
export type ExperimentVisualizationList = z.infer<typeof zExperimentVisualizationList>;
export type CreateExperimentVisualizationBody = z.infer<typeof zCreateExperimentVisualizationBody>;
export type UpdateExperimentVisualizationBody = z.infer<typeof zUpdateExperimentVisualizationBody>;
export type ListExperimentVisualizationsQuery = z.infer<typeof zListExperimentVisualizationsQuery>;
