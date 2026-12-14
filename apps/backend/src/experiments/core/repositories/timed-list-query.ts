import {
  READING_SERIES,
  READING_TIME,
  READING_VALUE,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentDataColumn,
  ExperimentTimedLists,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { pairedTraceFields } from "@repo/api/domains/experiment/visualizations/experiment-visualization-role-rules";

import type { QueryOrdering } from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import { AppError, failure, success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { ExperimentDataSource } from "../models/experiment-data.model";
import type { TableQuery } from "../ports/experiment-table-reads.port";

/** Expand the filtered, time-matched rows before either the read cap or its count. */
export function expandTimedLists(
  query: TableQuery,
  source: ExperimentDataSource,
  columns: string[],
  lists: ExperimentTimedLists,
  metadata: ExperimentDataColumn[],
  limit?: number,
  ordering?: QueryOrdering,
): Result<TableQuery> {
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
  if (columns.some((name) => name.startsWith("__openjii_reading_"))) {
    return failure(AppError.badRequest("Reading output names are reserved"));
  }
  const quote = (name: string) =>
    source === "store"
      ? `\`${name.replaceAll("\\", "\\\\").replaceAll("`", "\\`")}\``
      : `\`${name.replaceAll("`", "``")}\``;
  const literal = (name: string) => `'${name.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
  const context = columns.filter((name) => !names.includes(name));
  const projection = context.map(quote);
  const double = source === "store" ? "Nullable(Float64)" : "DOUBLE";
  const number = (field: string) =>
    source === "store"
      ? `JSONExtract(__openjii_reading_item, ${literal(field)}, 'Nullable(Float64)')`
      : `TRY_CAST(__openjii_reading_item.${quote(field)} AS DOUBLE)`;
  const branches = timedColumns.map(({ name, time, value }) => {
    const explode =
      source === "store"
        ? `ARRAY JOIN JSONExtractArrayRaw(ifNull(${quote(name)}, '[]')) AS __openjii_reading_item`
        : `LATERAL VIEW EXPLODE(${quote(name)}) __openjii_reading_items AS __openjii_reading_item`;
    return `SELECT ${[...projection, `${literal(name)} AS ${quote(READING_SERIES)}`, `${number(time)} AS ${quote(READING_TIME)}`, `${number(value)} AS ${quote(READING_VALUE)}`].join(", ")} FROM __openjii_reading_rows ${explode}`;
  });
  if (lists.includeRows) {
    branches.unshift(
      `SELECT ${[...projection, `'' AS ${quote(READING_SERIES)}`, `CAST(NULL AS ${double}) AS ${quote(READING_TIME)}`, `CAST(NULL AS ${double}) AS ${quote(READING_VALUE)}`].join(", ")} FROM __openjii_reading_rows`,
    );
  }
  // The parent query already applies experiment policy, chart filters and dashboard filters.
  const rowOrder =
    ordering && context.includes(ordering.column)
      ? `, ${quote(ordering.column)} ${ordering.direction === "DESC" ? "DESC" : "ASC"}`
      : "";
  const sql = `WITH __openjii_reading_rows AS (${query.sql}) SELECT * FROM (${branches.join(" UNION ALL ")}) __openjii_reading_points ORDER BY ${quote(READING_SERIES)}, ${quote(READING_TIME)}${rowOrder}${limit === undefined ? "" : ` LIMIT ${limit}`}`;
  return success({
    ...query,
    sql,
    columns:
      source === "store"
        ? [
            ...query.columns.filter((column) => context.includes(column.name)),
            { name: READING_SERIES, type: "STRING" },
            { name: READING_TIME, type: "DOUBLE" },
            { name: READING_VALUE, type: "DOUBLE" },
          ]
        : [],
  });
}
