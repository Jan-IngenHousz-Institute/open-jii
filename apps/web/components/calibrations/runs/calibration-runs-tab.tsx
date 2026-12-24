"use client";

import { ListPagination } from "@/components/list-pagination";
import { useCalibrationDefinitionRunChart } from "@/hooks/iot/useCalibrationDefinitionRunChart/useCalibrationDefinitionRunChart";
import { useCalibrationDefinitionRuns } from "@/hooks/iot/useCalibrationDefinitionRuns/useCalibrationDefinitionRuns";
import { useLocale } from "@/hooks/useLocale";
import { useState } from "react";

import type {
  CalibrationDefinitionRun,
  CalibrationDefinitionRunPoint,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Label } from "@repo/ui/components/label";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { cn } from "@repo/ui/lib/utils";

import { CalibrationRunComparison } from "./calibration-run-comparison";
import { CalibrationRunsChart } from "./calibration-runs-chart";
import { CalibrationRunsExportButton } from "./calibration-runs-export-button";
import { CalibrationRunsSelect } from "./calibration-runs-select";
import { CalibrationRunsTable } from "./calibration-runs-table";

const NO_POINTS: CalibrationDefinitionRunPoint[] = [];

interface CalibrationRunsTabProps {
  definitionId: string;
  calibrationName: string;
}

/** The runs of one calibration on the reader's devices: a coefficient over time above the runs. */
export function CalibrationRunsTab({ definitionId, calibrationName }: CalibrationRunsTabProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();

  const [page, setPage] = useState(1);
  const [block, setBlock] = useState<string>();
  const [coefficient, setCoefficient] = useState<string>();
  const [showTestRuns, setShowTestRuns] = useState(false);

  const runs = useCalibrationDefinitionRuns(definitionId, { page, showTestRuns });
  const chart = useCalibrationDefinitionRunChart(definitionId, { showTestRuns });

  function renderFailedRead(description: string, retry: () => Promise<unknown>) {
    return (
      <EmptyState
        size="inline"
        variant="error"
        description={description}
        action={
          <Button type="button" variant="outline" size="sm" onClick={() => void retry()}>
            {tCommon("errors.tryAgain")}
          </Button>
        }
      />
    );
  }

  // The chart's points settle which block the tab opens on, so the first draw waits for both.
  if (runs.isLoading || chart.isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }
  if (!runs.data) {
    return renderFailedRead(t("iot.calibration.loadError"), runs.refetch);
  }

  const { items, totalCount, totalPages, testRunCount } = runs.data;
  const hasTestRuns = testRunCount > 0;
  const hasRuns = totalCount > 0;
  if (!hasRuns && !hasTestRuns) {
    return <EmptyState description={t("iot.calibration.runsTab.empty")} />;
  }

  const points = chart.data?.runs ?? NO_POINTS;
  const comparison = compare(items, block);
  const hasSeveralBlocks = comparison.blocks.length > 1;
  const plotted =
    coefficient !== undefined && comparison.plottableCoefficients.includes(coefficient)
      ? coefficient
      : comparison.plottableCoefficients.at(0);

  function compare(listed: CalibrationDefinitionRun[], chosenBlock: string | undefined) {
    return new CalibrationRunComparison(listed, points, chosenBlock, t, tCommon, locale);
  }

  // The runs of every page can open on another block than the page on screen.
  function csvOf(listed: CalibrationDefinitionRun[]) {
    return compare(listed, comparison.block).csv();
  }

  function changeShowTestRuns(isShown: boolean) {
    setShowTestRuns(isShown);
    setPage(1);
  }

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">{t("iot.calibration.runsTab.description")}</p>

      <div className="flex flex-wrap items-center gap-4">
        {hasSeveralBlocks && comparison.block !== undefined && (
          <CalibrationRunsSelect
            id="calibration-runs-block"
            label={t("iot.calibration.runsTab.block")}
            value={comparison.block}
            options={comparison.blocks}
            onChange={setBlock}
          />
        )}
        {plotted !== undefined && (
          <CalibrationRunsSelect
            id="calibration-runs-coefficient"
            label={t("iot.calibration.runsTab.coefficient")}
            value={plotted}
            options={comparison.plottableCoefficients}
            onChange={setCoefficient}
          />
        )}
        {hasTestRuns && (
          <div className="flex items-center gap-2">
            <Switch
              id="calibration-runs-test-runs"
              checked={showTestRuns}
              onCheckedChange={changeShowTestRuns}
            />
            <Label htmlFor="calibration-runs-test-runs" className="text-xs">
              {t("iot.calibration.runsTab.showTestRuns", { count: testRunCount })}
            </Label>
          </div>
        )}
        <CalibrationRunsExportButton
          definitionId={definitionId}
          calibrationName={calibrationName}
          showTestRuns={showTestRuns}
          disabled={!hasRuns}
          toCsv={csvOf}
        />
      </div>

      {chart.data === undefined &&
        renderFailedRead(t("iot.calibration.runsTab.chartError"), chart.refetch)}
      {chart.data !== undefined && plotted !== undefined && (
        <CalibrationRunsChart
          points={points}
          totalCount={chart.data.totalCount}
          block={comparison.block}
          coefficient={plotted}
        />
      )}

      {hasRuns ? (
        <div
          aria-busy={runs.isPlaceholderData}
          inert={runs.isPlaceholderData}
          className={cn(
            "space-y-4 transition-opacity",
            runs.isPlaceholderData && "pointer-events-none opacity-50",
          )}
        >
          <CalibrationRunsTable comparison={comparison} />
          <ListPagination page={page} totalPages={totalPages} onPageChange={setPage} />
        </div>
      ) : (
        <EmptyState size="inline" description={t("iot.calibration.runsTab.onlyTestRuns")} />
      )}
    </div>
  );
}
