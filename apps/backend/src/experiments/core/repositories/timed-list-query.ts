import {
  EPOCH_TIME_BOUNDS,
  READING_SERIES,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentDataColumn,
  ExperimentTimedLists,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { pairedTraceFields } from "@repo/api/domains/experiment/visualizations/experiment-visualization-role-rules";
import { getColumnKind } from "@repo/api/transforms/column-type-utils";

import type { QueryOrdering } from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import type { SchemaData } from "../../../common/modules/databricks/services/sql/sql.types";
import { AppError, failure, success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { READING_PARENT_TIME, READING_PARENT_X } from "../ports/experiment-table-reads.port";
import type { TimedListRead } from "../ports/experiment-table-reads.port";

export function timedListRead(
  columns: string[],
  lists: ExperimentTimedLists,
  metadata: ExperimentDataColumn[],
  limit?: number,
  ordering?: QueryOrdering,
  hasX = true,
): Result<TimedListRead> {
  const names = [...new Set(lists.columns)];
  const timedColumns: { name: string; time: string; value: string }[] = [];
  for (const name of names) {
    const fields = pairedTraceFields(
      metadata.find((column) => column.name === name)?.type_text ?? "",
    );
    if (!columns.includes(name) || !fields)
      return failure(AppError.badRequest("Choose a list of numeric {t, v} readings"));
    timedColumns.push({ name, ...fields });
  }
  if (columns.some((name) => name.toLowerCase().startsWith("__openjii_reading_"))) {
    return failure(AppError.badRequest("Reading output names are reserved"));
  }
  const order = orderColumn(metadata, ordering?.column);
  const orderType = order?.type_text.toUpperCase();
  const kind = lists.includeRows && hasX ? getColumnKind(orderType) : undefined;
  const isProjected = columns.some(
    (name) =>
      name.toLowerCase() === order?.name.toLowerCase() && orderColumn(metadata, name) === order,
  );
  let parentKey: TimedListRead["parentKey"];
  if (kind === "numeric" && !isProjected) parentKey = READING_PARENT_X;
  // Ascending times already come back in place.
  if (kind === "temporal" && ordering?.direction === "DESC") parentKey = READING_PARENT_TIME;
  return success({
    lists: timedColumns,
    context: columns.filter((name) => !names.includes(name)),
    includeRows: lists.includeRows,
    orderType,
    parentTime: kind === "numeric" || kind === "temporal" ? kind : undefined,
    parentKey,
    ordering,
    limit,
  });
}

/** The warehouse ignores case in a column's name, so another spelling counts while it names one column. */
function orderColumn(metadata: ExperimentDataColumn[], name?: string) {
  const alike = metadata.filter((column) => column.name.toLowerCase() === name?.toLowerCase());
  return (
    alike.find((column) => column.name === name) ?? (alike.length === 1 ? alike[0] : undefined)
  );
}

/** The limit favours parents outside the epoch range. Only rearrange the parent slots that survived it. */
export function restoreParentOrder(
  rows: SchemaData["rows"],
  columns: ExperimentDataColumn[],
  ordering: QueryOrdering,
): void {
  const column = orderColumn(columns, ordering.column);
  if (!column || getColumnKind(column.type_text.toUpperCase()) !== "numeric") return;
  const x = columns.indexOf(column);
  // A timestamp is a time in any year. Only a plain number can fall outside the range of times.
  const isTime = column.name === READING_PARENT_TIME;
  const series = columns.findIndex(({ name }) => name === READING_SERIES);
  const missing: typeof rows = [];
  const below: typeof rows = [];
  const timed: typeof rows = [];
  const above: typeof rows = [];
  for (const row of rows) {
    if (row[series] !== "") continue;
    const value = Number(row[x]);
    if (row[x] === null || Number.isNaN(value)) missing.push(row);
    else if (isTime) timed.push(row);
    else if (value < EPOCH_TIME_BOUNDS.min) below.push(row);
    else if (value > EPOCH_TIME_BOUNDS.max) above.push(row);
    else timed.push(row);
  }

  let slot = 0;
  const place = (parent: (typeof rows)[number]) => {
    while (rows[slot][series] !== "") slot++;
    rows[slot++] = parent;
  };
  if (ordering.direction === "DESC") {
    above.forEach(place);
    // SQL already broke ties by row id. Reverse the order of times, preserving each tie.
    for (let end = timed.length; end > 0; ) {
      let start = end - 1;
      const time = Number(timed[start][x]);
      while (start > 0 && Number(timed[start - 1][x]) === time) start--;
      for (let i = start; i < end; i++) place(timed[i]);
      end = start;
    }
    below.forEach(place);
    missing.forEach(place);
  } else {
    // A question's numbers sort missing answers last in both directions, other columns first.
    const isMissingLast = ordering.mode?.kind === "number";
    if (!isMissingLast) missing.forEach(place);
    below.forEach(place);
    timed.forEach(place);
    above.forEach(place);
    if (isMissingLast) missing.forEach(place);
  }
}
