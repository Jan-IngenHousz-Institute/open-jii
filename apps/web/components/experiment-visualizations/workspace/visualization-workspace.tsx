"use client";

import { PlotlyPreload } from "@/components/charts/plotly-preload";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";

import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentChartType } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { isPlottableColumn } from "@repo/api/transforms/column-type-utils";
import { useTranslation } from "@repo/i18n";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { TooltipProvider } from "@repo/ui/components/tooltip";

import { useColumnMetadata } from "../../../hooks/experiment/useColumnMetadata/useColumnMetadata";
import { useExperimentTables } from "../../../hooks/experiment/useExperimentTables/useExperimentTables";
import { DataFreshness } from "../../experiment-data/data-freshness";
import type { ChartFormValues } from "../charts/chart-config";
import { configWithSupportedReferenceLines } from "../charts/chart-options";
import { getChartTypeDef } from "../charts/chart-registry";
import type { HeatmapValueRange } from "../charts/scientific/heatmap/options";
import { HeatmapPreviewValueRange } from "../charts/scientific/heatmap/preview-value-range";
import { ChartTypePicker } from "./chart-type-picker";
import { ChartAxisPreviewProvider } from "./context/chart-axis-preview-context";
import { WorkspaceCanvas } from "./workspace-canvas";
import { WorkspaceInspector } from "./workspace-inspector";

interface VisualizationWorkspaceProps {
  experimentId: string;
  visualizationId: string;
}

export function VisualizationWorkspace(props: VisualizationWorkspaceProps) {
  return (
    <ChartAxisPreviewProvider>
      <VisualizationWorkspaceContent {...props} />
    </ChartAxisPreviewProvider>
  );
}

function VisualizationWorkspaceContent({
  experimentId,
  visualizationId,
}: VisualizationWorkspaceProps) {
  const { t } = useTranslation("experimentVisualizations");
  const form = useFormContext<ChartFormValues>();

  const [pendingChartType, setPendingChartType] = useState<ExperimentChartType | null>(null);
  const [isInspectorOpen, setIsInspectorOpen] = useState(true);
  const heatmapValueRange = useRef<HeatmapValueRange>(undefined);

  const {
    tables,
    isLoading: isLoadingTables,
    error: tablesError,
  } = useExperimentTables(experimentId);

  const tableName = useWatch({ control: form.control, name: "dataConfig.tableName" });
  const watchedChartType = useWatch({ control: form.control, name: "chartType" });

  const join = useWatch({ control: form.control, name: "dataConfig.join" });

  const {
    columns: tableColumns,
    isLoading: isColumnsLoading,
    error: columnsError,
  } = useColumnMetadata(experimentId, tableName, join);

  // One plottable column list (complex types stripped). Each chart's
  // data-panel applies per-role kind filtering on top via
  // `filterColumnsForRole` from the visualization contracts.
  //
  // CONTRIBUTOR (STRUCT) and QUESTIONS (ARRAY<STRUCT>) would normally be
  // stripped here as kind="complex", but the bar chart accepts them on its
  // X axis to support per-contributor and per-question-answer histograms.
  // Keeping them in the list is safe for other chart types because
  // `filterColumnsForRole` re-drops complex kinds for any role whose
  // contract doesn't explicitly accept them.
  const columns = useMemo(
    () =>
      tableColumns.filter(
        (col) =>
          isPlottableColumn(col.type_text) ||
          col.type_text === WellKnownColumnTypes.CONTRIBUTOR ||
          col.type_text === WellKnownColumnTypes.DEVICE,
      ),
    [tableColumns],
  );

  const handleTableChange = (newTable: string) => {
    const currentDataSources = form.getValues("dataConfig.dataSources");
    // Reset column-bound state; traceType/axis/role survive.
    const reset = currentDataSources.map((ds) => ({
      ...ds,
      tableName: newTable,
      columnName: "",
      alias: "",
      aggregate: undefined,
      partitionColumn: "",
      orderColumn: "",
    }));
    form.setValue("dataConfig.dataSources", reset, { shouldDirty: true });
    form.setValue("dataConfig.join", undefined, { shouldDirty: true });
    form.setValue("dataConfig.aggregation", undefined, { shouldDirty: true });
    form.setValue("dataConfig.filters", undefined, { shouldDirty: true });
    form.setValue("config.xAxisTitle", "", { shouldDirty: true });
    form.setValue("config.yAxisTitle", "", { shouldDirty: true });
  };

  const applyChartType = (type: ExperimentChartType) => {
    const def = getChartTypeDef(type);
    const tableName = form.getValues("dataConfig.tableName");
    const referenceLines = form.getValues("config.referenceLines");
    form.setValue("chartFamily", def.family, { shouldDirty: true });
    form.setValue(
      "config",
      configWithSupportedReferenceLines(type, {
        ...def.defaultConfig(),
        ...(referenceLines && { referenceLines }),
      }),
      { shouldDirty: true },
    );
    form.setValue("dataConfig", def.defaultDataConfig(tableName), { shouldDirty: true });
    form.setValue("chartType", type, { shouldDirty: true });
  };

  const hasMeaningfulConfig = () => {
    const sources = form.getValues("dataConfig.dataSources");
    return sources.some((ds) => Boolean(ds.columnName));
  };

  const handleChartTypeChange = (type: ExperimentChartType) => {
    if (type === form.getValues("chartType")) {
      return;
    }
    if (hasMeaningfulConfig()) {
      setPendingChartType(type);
    } else {
      applyChartType(type);
    }
  };

  const handleConfirmChartTypeChange = () => {
    if (pendingChartType) {
      applyChartType(pendingChartType);
    }
    setPendingChartType(null);
  };

  const isLoadingShell = isLoadingTables;
  // A chart with no table yet reports the whole experiment.
  const freshnessTables =
    tableName === "" ? undefined : [tableName, ...(join ? [join.tableName] : [])];

  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-4 pb-6">
        <div className="flex items-center justify-between gap-2">
          <ChartTypePicker value={watchedChartType} onChange={handleChartTypeChange} />

          <div className="flex items-center gap-3">
            <DataFreshness experimentId={experimentId} tableNames={freshnessTables} />
            <Button
              type="button"
              variant="outline"
              size={isInspectorOpen ? "icon" : "sm"}
              onClick={() => setIsInspectorOpen((prev) => !prev)}
              aria-label={t(
                isInspectorOpen ? "workspace.inspector.collapse" : "workspace.inspector.expand",
              )}
              aria-expanded={isInspectorOpen}
              className="bg-card text-muted-foreground hover:text-foreground gap-2"
            >
              {isInspectorOpen ? (
                <PanelRightClose className="size-4" />
              ) : (
                <>
                  <PanelRightOpen className="size-4" />
                  <span>{t("workspace.inspector.expandLabel")}</span>
                </>
              )}
            </Button>
          </div>
        </div>

        <HeatmapPreviewValueRange.Provider value={heatmapValueRange}>
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
            <div className="flex min-w-0 flex-1 flex-col gap-4">
              <PlotlyPreload traceTypes={getChartTypeDef(watchedChartType).plotlyTraceTypes} />
              <WorkspaceCanvas
                control={form.control}
                experimentId={experimentId}
                visualizationId={visualizationId}
              />
            </div>

            {isInspectorOpen && (
              <div className="w-full lg:w-[320px] lg:shrink-0 xl:w-[380px] 2xl:w-[440px]">
                <WorkspaceInspector
                  form={form}
                  experimentId={experimentId}
                  tables={tables ?? []}
                  isTablesLoading={isLoadingTables}
                  tablesError={tablesError}
                  selectedTableName={tableName}
                  onTableChange={handleTableChange}
                  columns={columns}
                  isColumnsLoading={isColumnsLoading || isLoadingShell}
                  columnsError={columnsError}
                />
              </div>
            )}
          </div>
        </HeatmapPreviewValueRange.Provider>

        <AlertDialog
          open={pendingChartType !== null}
          onOpenChange={(open) => {
            if (!open) {
              setPendingChartType(null);
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("workspace.charts.switchConfirmTitle")}</AlertDialogTitle>
              <AlertDialogDescription>
                {t("workspace.charts.switchConfirmDescription")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("ui.actions.back")}</AlertDialogCancel>
              <AlertDialogAction onClick={handleConfirmChartTypeChange}>
                {t("workspace.charts.switchConfirm")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </TooltipProvider>
  );
}
