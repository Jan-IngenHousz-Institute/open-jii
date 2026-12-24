"use client";

import { orpcClient } from "@/lib/orpc";
import { Download, Loader2 } from "lucide-react";
import { useState } from "react";

import type { CalibrationDefinitionRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationRunComparison } from "./calibration-run-comparison";

const EXPORT_PAGE_SIZE = 100;

function downloadCsv(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** Keyed by id: a run recorded while the pages are read moves an earlier one onto the next page. */
async function readEveryRun(
  definitionId: string,
  showTestRuns: boolean,
): Promise<CalibrationDefinitionRun[]> {
  const runs = new Map<string, CalibrationDefinitionRun>();
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    const answer = await orpcClient.iot.listCalibrationDefinitionRuns({
      definitionId,
      page,
      pageSize: EXPORT_PAGE_SIZE,
      testRuns: showTestRuns ? "true" : undefined,
    });

    for (const run of answer.items) {
      runs.set(run.id, run);
    }
    totalPages = answer.totalPages;
    page += 1;
  }

  return [...runs.values()];
}

interface CalibrationRunsExportButtonProps {
  definitionId: string;
  calibrationName: string;
  showTestRuns: boolean;
  disabled: boolean;
  /** The file's text for these runs, with the columns the table shows. */
  toCsv: (runs: CalibrationDefinitionRun[]) => string;
}

/** Downloads every run the tab lists, on whichever page, as one CSV file. */
export function CalibrationRunsExportButton({
  definitionId,
  calibrationName,
  showTestRuns,
  disabled,
  toCsv,
}: CalibrationRunsExportButtonProps) {
  const { t } = useTranslation("iot");
  const [isExporting, setIsExporting] = useState(false);

  async function exportRuns() {
    setIsExporting(true);

    try {
      const runs = await readEveryRun(definitionId, showTestRuns);
      downloadCsv(CalibrationRunComparison.fileName(calibrationName, new Date()), toCsv(runs));
    } catch {
      toast({
        description: t("iot.calibration.runsTab.exportFailed"),
        variant: "destructive",
      });
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="ml-auto"
      onClick={exportRuns}
      disabled={disabled || isExporting}
      aria-busy={isExporting}
    >
      {isExporting ? (
        <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
      ) : (
        <Download className="mr-2 size-4" aria-hidden />
      )}
      {t("iot.calibration.runsTab.export")}
    </Button>
  );
}
