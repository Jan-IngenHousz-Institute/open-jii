import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";

/** Wire-ready dotted path; struct columns route through their identity sub-field. */
export function filterColumnPathFor(column: ExperimentDataColumn): string {
  if (column.type_text === WellKnownColumnTypes.CONTRIBUTOR) {
    return `${column.name}.id`;
  }
  if (column.type_text === WellKnownColumnTypes.DEVICE) {
    return `${column.name}.serial_number`;
  }
  return column.name;
}

export function parentColumnName(filterColumn: string): string {
  const dot = filterColumn.indexOf(".");
  return dot === -1 ? filterColumn : filterColumn.slice(0, dot);
}

export function filterColumnMetadata(
  columns: ExperimentDataColumn[],
  filterColumn: string,
): ExperimentDataColumn | undefined {
  return (
    columns.find((column) => column.name === filterColumn) ??
    columns.find((column) => filterColumnPathFor(column) === filterColumn) ??
    columns.find((column) => column.name === parentColumnName(filterColumn))
  );
}
