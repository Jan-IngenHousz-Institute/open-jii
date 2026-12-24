"use client";

import type { CalibrationDefinitionRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@repo/ui/components/table";

import type { CalibrationRunComparison } from "./calibration-run-comparison";
import { CalibrationRunsTableRow } from "./calibration-runs-table-row";

/** One page of runs in the chosen block, with the columns the export writes. */
export function CalibrationRunsTable({ comparison }: { comparison: CalibrationRunComparison }) {
  function renderHeader(header: string) {
    return <TableHead key={header}>{header}</TableHead>;
  }

  function renderRun(run: CalibrationDefinitionRun) {
    return <CalibrationRunsTableRow key={run.id} run={run} comparison={comparison} />;
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>{comparison.headers().map(renderHeader)}</TableRow>
        </TableHeader>
        <TableBody>{comparison.runs.map(renderRun)}</TableBody>
      </Table>
    </div>
  );
}
