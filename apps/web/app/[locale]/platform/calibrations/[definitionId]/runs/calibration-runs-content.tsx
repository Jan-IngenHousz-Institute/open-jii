"use client";

import { CalibrationRunsTab } from "@/components/calibrations/runs/calibration-runs-tab";
import { useCalibrationDefinition } from "@/hooks/iot/useCalibrationDefinition/useCalibrationDefinition";
import { use } from "react";

interface CalibrationRunsContentProps {
  params: Promise<{ definitionId: string }>;
}

/** Calibration runs route; the layout's detail query supplies the cached name. */
export default function CalibrationRunsContent({ params }: CalibrationRunsContentProps) {
  const { definitionId } = use(params);
  const { data } = useCalibrationDefinition(definitionId);

  if (data === undefined) {
    return null;
  }

  return <CalibrationRunsTab definitionId={definitionId} calibrationName={data.name} />;
}
