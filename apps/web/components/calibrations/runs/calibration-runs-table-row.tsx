"use client";

import { CalibrationRunStatusBadge } from "@/components/iot-devices/calibration/run/calibration-run-status-badge";
import { CalibrationTestRunBadge } from "@/components/iot-devices/calibration/run/calibration-test-run-badge";
import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { useLocale } from "@/hooks/useLocale";
import { useRouter } from "next/navigation";

import type { CalibrationDefinitionRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { TableCell, TableRow } from "@repo/ui/components/table";

import { CalibrationRunComparison } from "./calibration-run-comparison";

interface CalibrationRunsTableRowProps {
  run: CalibrationDefinitionRun;
  comparison: CalibrationRunComparison;
}

/** One run; selecting it opens its Session record on its device's Calibration tab. */
export function CalibrationRunsTableRow({ run, comparison }: CalibrationRunsTableRowProps) {
  const locale = useLocale();
  const router = useRouter();

  const recordHref = `/${locale}/platform/devices/${run.deviceId}/calibration?run=${run.id}`;

  function openRecord() {
    router.push(recordHref);
  }

  // The link navigates itself; the row's own handler would push the same route twice.
  function keepToLink(event: React.MouseEvent) {
    event.stopPropagation();
  }

  function renderCoefficient(name: string) {
    return (
      <TableCell key={name} className="text-right tabular-nums">
        {comparison.coefficientText(run, name)}
      </TableCell>
    );
  }

  return (
    <TableRow className="hover:bg-muted/50 cursor-pointer" onClick={openRecord}>
      <TableCell>
        <IntentLink href={recordHref} onClick={keepToLink} className="font-medium hover:underline">
          {run.deviceName}
        </IntentLink>
      </TableCell>
      <TableCell className="text-muted-foreground whitespace-nowrap text-xs tabular-nums">
        {comparison.dateText(run)}
      </TableCell>
      <TableCell>
        {CalibrationRunComparison.isTestRun(run) ? (
          <CalibrationTestRunBadge />
        ) : (
          comparison.versionText(run)
        )}
      </TableCell>
      <TableCell>
        <CalibrationRunStatusBadge status={run.status} />
      </TableCell>
      <TableCell>{comparison.operatorText(run)}</TableCell>
      <TableCell className="max-w-64 break-words text-xs">
        {comparison.referenceText(run)}
      </TableCell>
      {comparison.coefficients.map(renderCoefficient)}
      <TableCell className="text-right tabular-nums">{comparison.r2Text(run)}</TableCell>
      <TableCell>{comparison.writtenText(run)}</TableCell>
    </TableRow>
  );
}
