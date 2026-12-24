"use client";

import { useCalibrationDefinitionRuns } from "@/hooks/iot/useCalibrationDefinitionRuns/useCalibrationDefinitionRuns";
import { useLocale } from "@/hooks/useLocale";
import { Download } from "lucide-react";
import { useState } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";
import { Label } from "@repo/ui/components/label";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";

import { CalibrationRunComparison } from "./calibration-run-comparison";
import { CalibrationRunsChart } from "./calibration-runs-chart";
import { CalibrationRunsSelect } from "./calibration-runs-select";
import { CalibrationRunsTable } from "./calibration-runs-table";

function downloadCsv(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

interface CalibrationRunsTabProps {
  definitionId: string;
  calibrationName: string;
}

/** Every run of one calibration on the reader's devices: a coefficient over time above the runs. */
export function CalibrationRunsTab({ definitionId, calibrationName }: CalibrationRunsTabProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();
  const runs = useCalibrationDefinitionRuns(definitionId);

  const [block, setBlock] = useState<string>();
  const [coefficient, setCoefficient] = useState<string>();
  const [showTestRuns, setShowTestRuns] = useState(false);

  if (runs.isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }
  if (runs.isError) {
    return (
      <EmptyState size="inline" variant="error" description={t("iot.calibration.loadError")} />
    );
  }
  if (!runs.data || runs.data.length === 0) {
    return <EmptyState description={t("iot.calibration.runsTab.empty")} />;
  }

  const comparison = new CalibrationRunComparison(
    runs.data,
    { block, showTestRuns },
    t,
    tCommon,
    locale,
  );
  const hasSeveralBlocks = comparison.blocks.length > 1;
  const hasTestRuns = comparison.testRunCount > 0;
  const plotted =
    coefficient !== undefined && comparison.plottableCoefficients.includes(coefficient)
      ? coefficient
      : comparison.plottableCoefficients.at(0);

  function exportRows() {
    downloadCsv(CalibrationRunComparison.fileName(calibrationName, new Date()), comparison.csv());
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
              onCheckedChange={setShowTestRuns}
            />
            <Label htmlFor="calibration-runs-test-runs" className="text-xs">
              {t("iot.calibration.runsTab.showTestRuns", { count: comparison.testRunCount })}
            </Label>
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={exportRows}
          disabled={comparison.runs.length === 0}
        >
          <Download className="mr-2 size-4" aria-hidden />
          {t("iot.calibration.runsTab.export")}
        </Button>
      </div>

      {plotted !== undefined && (
        <CalibrationRunsChart series={comparison.series(plotted)} coefficient={plotted} />
      )}
      <CalibrationRunsTable comparison={comparison} />
    </div>
  );
}
