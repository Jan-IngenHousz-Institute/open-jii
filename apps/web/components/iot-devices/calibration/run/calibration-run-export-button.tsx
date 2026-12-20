"use client";

import { Download } from "lucide-react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { CalibrationRunExport } from "./calibration-run-export";
import type { CalibrationRunExportSource } from "./calibration-run-export";

function downloadJson(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

interface CalibrationRunExportButtonProps {
  source: CalibrationRunExportSource;
  /** Held while a read the file is built from has not answered, so the file never leaves a write out. */
  disabled: boolean;
}

/** Downloads the run as one JSON file, built from what the record already read. */
export function CalibrationRunExportButton({ source, disabled }: CalibrationRunExportButtonProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");

  function exportRun() {
    const runExport = new CalibrationRunExport(source, tCommon);
    downloadJson(runExport.fileName(), runExport.json());
  }

  return (
    <Button type="button" variant="outline" size="sm" onClick={exportRun} disabled={disabled}>
      <Download className="mr-2 size-4" aria-hidden />
      {t("iot.calibration.run.export")}
    </Button>
  );
}
