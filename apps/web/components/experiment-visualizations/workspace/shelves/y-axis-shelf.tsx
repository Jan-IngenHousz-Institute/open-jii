"use client";

import { Plus } from "lucide-react";
import type { UseFormReturn } from "react-hook-form";
import { useWatch } from "react-hook-form";

import {
  aggregateKind,
  MAX_TIMED_LIST_COLUMNS,
  takesWindow,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentAggregationFunction } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  isPairedTraceType,
  filterColumnsForRole,
} from "@repo/api/domains/experiment/visualizations/experiment-visualization-role-rules";
import type {
  ExperimentChartType,
  ExperimentSeriesTraceType,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { getColumnKind } from "@repo/api/transforms/column-type-utils";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@repo/ui/components/form";
import { Input } from "@repo/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import { canUseHorizontalBars, effectiveSeriesAxis } from "../../charts/cartesian/series-axis";
import { defaultAxisTypeFor } from "../../charts/chart-config";
import type { ChartFormValues } from "../../charts/chart-config";
import { getDefaultSeriesColor } from "../../charts/colors/palettes";
import {
  forcesLinearAxis,
  getDataSourceAggregate,
  setDataSourceAggregate,
  syncDataSourceAggregation,
} from "../../charts/data/aggregation";
import {
  dataSourcesByRole,
  firstDataSourceByRole,
  makeDataSource,
  timedListsOf,
} from "../../charts/data/data-sources";
import { useDataSourcesFieldArray } from "../context/data-sources-field-array-context";
import { AGG_NONE, YSeriesItem } from "./y-series-item";

interface AggregateOption {
  value: ExperimentAggregationFunction;
  label: string;
  requiresXColumn?: boolean;
  disabledReason?: string;
}

// `cumsum` produces a running total across the X-axis ordering;
// disabled without an X column to define the order.
const AGG_FUNCTIONS: AggregateOption[] = [
  { value: "sum", label: "Sum" },
  { value: "avg", label: "Average" },
  { value: "count", label: "Count" },
  { value: "count_distinct", label: "Distinct count" },
  { value: "min", label: "Min" },
  { value: "max", label: "Max" },
  { value: "std", label: "Std dev" },
  { value: "var", label: "Variance" },
  { value: "cumsum", label: "Cumulative sum", requiresXColumn: true },
  { value: "previous", label: "previous" },
  { value: "change_from_previous", label: "change_from_previous" },
  { value: "row_number", label: "row_number" },
  { value: "latest", label: "latest" },
  { value: "earliest", label: "earliest" },
];

export interface YAxisShelfProps {
  form: UseFormReturn<ChartFormValues>;
  columns: ExperimentDataColumn[];
  chartType?: ExperimentChartType;
  showSeriesColor?: boolean;
  maxSeries?: number;
  hideAxisType?: boolean;
  showCartesianControls?: boolean;
  defaultTraceType?: ExperimentSeriesTraceType;
  hideAggregate?: boolean;
  showErrorColumn?: boolean;
  errorColumns?: ExperimentDataColumn[];
}

export function YAxisShelf({
  form,
  columns,
  chartType,
  showSeriesColor = true,
  maxSeries,
  hideAxisType = false,
  showCartesianControls = false,
  defaultTraceType,
  hideAggregate = false,
  showErrorColumn = false,
  errorColumns,
}: YAxisShelfProps) {
  const { t } = useTranslation("experimentVisualizations");

  // Error columns default to numeric subset; callers can override.
  const effectiveErrorColumns =
    errorColumns ?? columns.filter((c) => getColumnKind(c.type_text) === "numeric");

  const { append, remove } = useDataSourcesFieldArray();

  const sources = useWatch({ control: form.control, name: "dataConfig.dataSources" });
  const aggregation = useWatch({ control: form.control, name: "dataConfig.aggregation" });
  const orientation = useWatch({ control: form.control, name: "config.orientation" });

  const ySources = dataSourcesByRole(sources, "y");
  const hasTimedLists = sources.some((source) => source.timedList);
  const colorSources = dataSourcesByRole(sources, "color");
  const isColorMapped = colorSources.length > 0 && Boolean(colorSources[0].source.columnName);
  const xColumnName = firstDataSourceByRole(sources, "x")?.source.columnName ?? "";
  const faceted = sources.some((source) => source.role === "facet" && source.columnName);
  const horizontalBars = orientation === "h" && canUseHorizontalBars(ySources, defaultTraceType);
  const usedAxes = new Set(
    ySources.map(({ source }, index) =>
      effectiveSeriesAxis(source.axis, index, faceted, horizontalBars),
    ),
  );
  const usedOverlayAxes = ([2, 3, 4, 5, 6] as const).filter((axis) =>
    usedAxes.has(axis === 2 ? "secondary" : `y${axis}`),
  );
  const numberedLabels = showCartesianControls && usedAxes.size > 1;
  const yAxisTitleLabel = numberedLabels
    ? t("workspace.shelves.numberedAxisTitle", { index: 1 })
    : t(showCartesianControls ? "workspace.shelves.yAxisTitle" : "workspace.shelves.axisTitle");
  const yAxisScaleLabel = numberedLabels
    ? t("workspace.shelves.numberedAxisType", { index: 1 })
    : t(showCartesianControls ? "workspace.shelves.yAxisScale" : "workspace.shelves.axisType");
  const canAddSeries = maxSeries === undefined || ySources.length < maxSeries;

  // GROUP BY activates when X is bucketed or any sibling has a row aggregate
  // (window-only `cumsum` doesn't impose GROUP BY).
  const xIsBucketed = Boolean(
    aggregation?.groupBy?.find((g) => g.column === xColumnName)?.timeBucket,
  );
  const anySiblingHasRowAggregate = sources.some(
    (ds) => ds.aggregate && aggregateKind(ds.aggregate) === "row",
  );
  const groupByActive =
    Boolean(aggregation?.groupBy?.length) || xIsBucketed || anySiblingHasRowAggregate;

  const supportsTimedLists = chartType === "line" || chartType === "scatter";
  const aggregationActive =
    groupByActive || Boolean(aggregation?.functions?.length) || sources.some((ds) => ds.aggregate);

  const defaultSeriesName = (
    columnName: string,
    aggregate: ExperimentAggregationFunction | undefined,
  ) => {
    if (aggregate === "row_number") return t("workspace.shelves.rowNumberSeriesName");
    if (
      aggregate === "change_from_previous" &&
      getColumnKind(columns.find((column) => column.name === columnName)?.type_text) === "temporal"
    ) {
      return t("workspace.shelves.temporalChangeSeriesName", { column: columnName });
    }
    return columnName;
  };

  const updateAutomaticLabels = (
    dsIndex: number,
    previous: (typeof sources)[number],
    nextColumn: string,
    nextAggregate: ExperimentAggregationFunction | undefined,
    first: boolean,
  ) => {
    const previousDefault = defaultSeriesName(previous.columnName, previous.aggregate);
    const nextDefault = defaultSeriesName(nextColumn, nextAggregate);
    if (!previous.alias || previous.alias === previousDefault) {
      form.setValue(`dataConfig.dataSources.${dsIndex}.alias`, nextDefault, { shouldDirty: true });
    }
    if (first) {
      const title = form.getValues("config.yAxisTitle");
      if (!title || title === previousDefault) {
        form.setValue("config.yAxisTitle", nextDefault, { shouldDirty: true });
      }
    }
  };

  const handleColumnChange = (value: string, seriesIndex: number) => {
    const yEntry = ySources[seriesIndex];
    const isTimedList =
      supportsTimedLists &&
      isPairedTraceType(columns.find((column) => column.name === value)?.type_text ?? "");
    form.setValue(
      `dataConfig.dataSources.${yEntry.index}.timedList`,
      isTimedList ? true : undefined,
      { shouldDirty: true },
    );
    if (isTimedList) {
      setDataSourceAggregate(form, yEntry.index, undefined, xColumnName);
    }
    const label = defaultSeriesName(value, isTimedList ? undefined : yEntry.source.aggregate);
    if (seriesIndex === 0) {
      form.setValue("config.yAxisTitle", label);
      // Only the first Y series defines the axis; others just add traces.
      const picked = columns.find((c) => c.name === value);
      form.setValue(
        "config.yAxisType",
        forcesLinearAxis(yEntry.source.aggregate)
          ? "linear"
          : defaultAxisTypeFor(picked?.type_text),
        {
          shouldDirty: true,
        },
      );
    }
    form.setValue(`dataConfig.dataSources.${yEntry.index}.alias`, label);

    if (isTimedList) return;

    // If aggregation is active elsewhere, a new Y without an aggregate would
    // silently drop from SQL projection — default to AVG to keep it visible.
    const yEntryDsIndex = yEntry.index;
    const existingAggregate = form.getValues("dataConfig.dataSources")[yEntryDsIndex]?.aggregate;
    if (existingAggregate !== undefined) {
      setDataSourceAggregate(form, yEntryDsIndex, existingAggregate, xColumnName);
    } else if (value) {
      const currentAggregation = form.getValues("dataConfig.aggregation");
      const xBucket = currentAggregation?.groupBy?.find(
        (g) => g.column === xColumnName,
      )?.timeBucket;
      const otherSourcesAggregating = form
        .getValues("dataConfig.dataSources")
        .some(
          (ds, i) => i !== yEntryDsIndex && ds.aggregate && aggregateKind(ds.aggregate) === "row",
        );
      if (xBucket || otherSourcesAggregating) {
        setDataSourceAggregate(form, yEntryDsIndex, "avg", xColumnName);
      }
    }
  };

  const handleAggregateChange = (raw: string, dsIndex: number) => {
    const fn = raw === AGG_NONE ? undefined : pickAggregate(raw);
    const source = form.getValues("dataConfig.dataSources")[dsIndex];
    if (
      chartType &&
      source.columnName &&
      !filterColumnsForRole(columns, chartType, "y", fn).some((c) => c.name === source.columnName)
    ) {
      form.setValue(`dataConfig.dataSources.${dsIndex}.columnName`, "", { shouldDirty: true });
      form.setValue(`dataConfig.dataSources.${dsIndex}.alias`, "", { shouldDirty: true });
      if (ySources[0]?.index === dsIndex)
        form.setValue("config.yAxisTitle", "", { shouldDirty: true });
    }
    const previousForcedLinear = forcesLinearAxis(source.aggregate);
    const nextForcedLinear = forcesLinearAxis(fn);
    if (ySources[0]?.index === dsIndex && previousForcedLinear !== nextForcedLinear) {
      const columnName = form.getValues(`dataConfig.dataSources.${dsIndex}.columnName`);
      const picked = columns.find((column) => column.name === columnName);
      form.setValue(
        "config.yAxisType",
        nextForcedLinear ? "linear" : defaultAxisTypeFor(picked?.type_text),
        { shouldDirty: true },
      );
    }
    updateAutomaticLabels(
      dsIndex,
      source,
      form.getValues(`dataConfig.dataSources.${dsIndex}.columnName`),
      fn,
      ySources[0]?.index === dsIndex,
    );
    setDataSourceAggregate(form, dsIndex, fn, xColumnName);
  };

  // Shelf hides per-series overrides on the first Y; clear lingering
  // traceType/axis from a former 2nd+ ordinal so saved data tracks UI.
  const handleRemoveSeries = (dsIndex: number) => {
    remove(dsIndex);
    if (supportsTimedLists && sources.some((source) => source.aggregate)) {
      syncDataSourceAggregation(form, xColumnName ? [xColumnName] : []);
    }
    const newFirstY = dataSourcesByRole(form.getValues("dataConfig.dataSources"), "y").at(0);
    if (newFirstY) {
      if (newFirstY.source.traceType !== undefined) {
        form.setValue(`dataConfig.dataSources.${newFirstY.index}.traceType` as const, undefined, {
          shouldDirty: true,
        });
      }
      if (newFirstY.source.axis !== undefined) {
        form.setValue(`dataConfig.dataSources.${newFirstY.index}.axis` as const, undefined, {
          shouldDirty: true,
        });
      }
    }
  };

  const handleAddSeries = () => {
    const tableName = form.getValues("dataConfig.tableName");
    append(makeDataSource(tableName, "y"));

    const currentColors = form.getValues("config.color");
    const next = getDefaultSeriesColor(ySources.length);
    if (Array.isArray(currentColors)) {
      form.setValue("config.color", [...currentColors, next]);
    } else {
      form.setValue("config.color", [currentColors ?? "#3b82f6", next]);
    }
  };

  const series = ySources.map((entry, seriesIndex) => {
    const dsIndex = entry.index;
    const seriesColumn = entry.source.columnName;
    const aggregateValue = getDataSourceAggregate(sources, dsIndex) ?? AGG_NONE;
    // Skip the silent-drop warning when the series's own column is itself
    // a `groupBy` key (heatmap/contour treat Y as a positional axis).
    const seriesColumnIsGroupKey = Boolean(
      seriesColumn && aggregation?.groupBy?.some((g) => g.column === seriesColumn),
    );
    const willBeSilentlyDropped =
      groupByActive && !entry.source.aggregate && Boolean(seriesColumn) && !seriesColumnIsGroupKey;
    const siblings = sources.filter((_, index) => index !== dsIndex);
    // Replacing a unique timed column frees its slot. Reusing one costs no slot.
    const timedColumns = supportsTimedLists ? (timedListsOf(siblings)?.columns ?? []) : [];
    const atLimit = timedColumns.length >= MAX_TIMED_LIST_COLUMNS;
    const seriesColumns = chartType
      ? filterColumnsForRole(columns, chartType, "y", entry.source.aggregate).filter(
          (column) =>
            (!aggregationActive && (!atLimit || timedColumns.includes(column.name))) ||
            !isPairedTraceType(column.type_text),
        )
      : columns;
    const hasRowWindowSibling = siblings.some(
      (source) => source.aggregate && aggregateKind(source.aggregate) === "rowWindow",
    );
    const ownKind = entry.source.aggregate && aggregateKind(entry.source.aggregate);
    const groupedElsewhere =
      Boolean(aggregation?.groupBy?.some((group) => group.timeBucket)) ||
      siblings.some((source) => source.aggregate && aggregateKind(source.aggregate) === "row") ||
      (ownKind !== "row" && Boolean(aggregation?.groupBy?.length));
    const rowWindowConflict = ownKind === "rowWindow" && groupByActive;
    const aggregateOptions = buildAggregateOptions(groupedElsewhere, hasRowWindowSibling, t);
    return {
      entry,
      seriesIndex,
      dsIndex,
      seriesColumn,
      seriesColumns,
      aggregateValue,
      willBeSilentlyDropped,
      rowWindowConflict,
      aggregateOptions,
    };
  });
  const groupingColumns = [
    ...new Set(
      [
        ...(aggregation?.groupBy?.map((group) => group.column) ?? []),
        ...sources
          .filter((source) => source.role === "color" || source.role === "facet")
          .map((source) => source.columnName),
      ].filter(Boolean),
    ),
  ];
  const windowColumns = columns.filter((column) =>
    ["numeric", "temporal", "categorical"].includes(getColumnKind(column.type_text) ?? ""),
  );

  return (
    <section className="space-y-3">
      <header className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{t("workspace.shelves.yAxis")}</h3>
        {canAddSeries && (
          <Button type="button" variant="ghost" size="sm" onClick={handleAddSeries}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {t("workspace.shelves.addSeries")}
          </Button>
        )}
      </header>

      <div className="space-y-3">
        {series.map(
          ({
            entry,
            seriesIndex,
            dsIndex,
            seriesColumn,
            seriesColumns,
            aggregateValue,
            willBeSilentlyDropped,
            rowWindowConflict,
            aggregateOptions,
          }) => (
            <YSeriesItem
              key={entry.source.role + dsIndex}
              form={form}
              dsIndex={dsIndex}
              seriesIndex={seriesIndex}
              faceted={faceted}
              seriesColumn={seriesColumn}
              canRemove={ySources.length > 1}
              willBeSilentlyDropped={willBeSilentlyDropped}
              aggregateValue={aggregateValue}
              columns={seriesColumns}
              allowAggregateWithoutColumn={chartType !== undefined && !supportsTimedLists}
              effectiveErrorColumns={effectiveErrorColumns}
              xColumnName={xColumnName}
              aggregateOptions={aggregateOptions}
              rowWindowConflict={rowWindowConflict}
              groupingColumns={groupingColumns}
              windowColumns={windowColumns}
              showCartesianControls={showCartesianControls && !horizontalBars}
              showErrorColumn={showErrorColumn}
              showSeriesColor={showSeriesColor}
              hideAggregate={hideAggregate || hasTimedLists}
              isColorMapped={isColorMapped}
              defaultTraceType={defaultTraceType}
              onColumnChange={handleColumnChange}
              onAggregateChange={handleAggregateChange}
              onRemove={handleRemoveSeries}
            />
          ),
        )}
      </div>

      <div className={hideAxisType ? "" : "grid grid-cols-2 gap-3"}>
        <FormField
          control={form.control}
          name="config.yAxisTitle"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="text-xs font-medium">{yAxisTitleLabel}</FormLabel>
              <FormControl>
                <Input
                  placeholder={t("workspace.shelves.axisTitlePlaceholder")}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {!hideAxisType && (
          <FormField
            control={form.control}
            name="config.yAxisType"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-medium">{yAxisScaleLabel}</FormLabel>
                <Select value={String(field.value ?? "linear")} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="linear">{t("workspace.axisTypes.linear")}</SelectItem>
                    <SelectItem value="log">{t("workspace.axisTypes.log")}</SelectItem>
                    <SelectItem value="date">{t("workspace.axisTypes.date")}</SelectItem>
                    <SelectItem value="category">{t("workspace.axisTypes.category")}</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
      </div>

      {showCartesianControls &&
        usedOverlayAxes.map((axis) => (
          <div key={axis} className="grid grid-cols-2 gap-3">
            <FormField
              control={form.control}
              name={`config.y${axis}AxisTitle`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-medium">
                    {axis === 2
                      ? t("workspace.shelves.secondaryAxisTitle")
                      : t("workspace.shelves.numberedAxisTitle", { index: axis })}
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder={
                        axis === 2
                          ? t("workspace.shelves.secondaryAxisTitlePlaceholder")
                          : undefined
                      }
                      value={field.value ?? ""}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      name={field.name}
                      ref={field.ref}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name={`config.y${axis}AxisType`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-medium">
                    {axis === 2
                      ? t("workspace.shelves.secondaryAxisType")
                      : t("workspace.shelves.numberedAxisType", { index: axis })}
                  </FormLabel>
                  <Select value={String(field.value ?? "linear")} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="linear">{t("workspace.axisTypes.linear")}</SelectItem>
                      <SelectItem value="log">{t("workspace.axisTypes.log")}</SelectItem>
                      {axis === 2 && (
                        <SelectItem value="date">{t("workspace.axisTypes.date")}</SelectItem>
                      )}
                      {axis === 2 && (
                        <SelectItem value="category">
                          {t("workspace.axisTypes.category")}
                        </SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        ))}
    </section>
  );
}

function pickAggregate(raw: string): ExperimentAggregationFunction | undefined {
  return AGG_FUNCTIONS.find((agg) => agg.value === raw)?.value;
}

function buildAggregateOptions(
  groupedElsewhere: boolean,
  hasRowWindowSibling: boolean,
  translate: (key: string) => string,
): AggregateOption[] {
  return AGG_FUNCTIONS.map((option) => ({
    ...option,
    label: takesWindow(option.value)
      ? translate(`workspace.shelves.windowFunctions.${option.value}`)
      : option.label,
    disabledReason:
      aggregateKind(option.value) === "rowWindow" && groupedElsewhere
        ? translate("workspace.shelves.rowWindowNeedsRawRows")
        : aggregateKind(option.value) === "row" && hasRowWindowSibling
          ? translate("workspace.shelves.aggregateConflictsWithRowWindow")
          : undefined,
  }));
}
