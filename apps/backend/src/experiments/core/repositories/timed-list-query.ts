import type {
  ExperimentDataColumn,
  ExperimentTimedLists,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { pairedTraceFields } from "@repo/api/domains/experiment/visualizations/experiment-visualization-role-rules";
import { getColumnKind } from "@repo/api/transforms/column-type-utils";

import type { QueryOrdering } from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import { AppError, failure, success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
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
  const orderType = metadata
    .find((column) => column.name === ordering?.column)
    ?.type_text.toUpperCase();
  const kind = lists.includeRows && hasX ? getColumnKind(orderType) : undefined;
  return success({
    lists: timedColumns,
    context: columns.filter((name) => !names.includes(name)),
    includeRows: lists.includeRows,
    orderType,
    parentTime: kind === "numeric" || kind === "temporal" ? kind : undefined,
    ordering,
    limit,
  });
}
