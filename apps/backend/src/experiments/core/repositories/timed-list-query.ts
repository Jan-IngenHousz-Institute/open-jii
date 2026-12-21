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

import { SqlQueryBuilder } from "../../../common/modules/databricks/services/query-builder/query-builder.base";
import type { QueryOrdering } from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import { StoreQueryBuilder } from "../../../common/modules/serving-store/services/query-builder/store-query-builder";
import { AppError, failure, success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { ExperimentDataSource } from "../models/experiment-data.model";
import type { TableQuery } from "../ports/experiment-table-reads.port";

export const READING_ORDER = "__openjii_reading_order";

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
  if (columns.some((name) => name.toLowerCase().startsWith("__openjii_reading_"))) {
    return failure(AppError.badRequest("Reading output names are reserved"));
  }
  const dialect = source === "store" ? new StoreQueryBuilder() : new SqlQueryBuilder();
  const quote = (name: string) => dialect.quoteName(name);
  const literal = (name: string) => dialect.escapeValue(name);
  const context = columns.filter((name) => !names.includes(name));
  const projection = context.map(quote);
  const output = [...projection, quote(READING_SERIES), quote(READING_TIME), quote(READING_VALUE)];
  const order = [quote(READING_SERIES), quote(READING_TIME)];
  if (ordering) {
    projection.push(quote(READING_ORDER));
    const type = query.columns.find((column) => column.name === ordering.column)?.type;
    order.push(dialect.projectedOrdering(ordering, READING_ORDER, type));
  }
  // A list can repeat a time. Preserve its original position after the parent
  // keys, without projecting it to the caller or computing it for a count.
  const capped = limit !== undefined;
  const position = quote("__openjii_reading_position");
  if (capped) {
    order.push(position);
    // Without a row id, separate different values at the same time and position.
    if (!ordering?.rowId && ordering?.column !== "id")
      order.push(`${quote(READING_VALUE)} ASC NULLS LAST`);
  }
  const double = source === "store" ? "Nullable(Float64)" : "DOUBLE";
  const number = (field: string) =>
    source === "store"
      ? `JSONExtract(__openjii_reading_item, ${literal(field)}, 'Nullable(Float64)')`
      : `TRY_CAST(__openjii_reading_item.${quote(field)} AS DOUBLE)`;
  const explode = (name: string) => {
    if (source === "store") {
      const items = `JSONExtractArrayRaw(ifNull(${quote(name)}, '[]'))`;
      const positions = capped ? `, arrayEnumerate(${items}) AS ${position}` : "";
      return `ARRAY JOIN ${items} AS __openjii_reading_item${positions}`;
    }
    const generator = capped ? "POSEXPLODE" : "EXPLODE";
    const aliases = capped ? `${position}, __openjii_reading_item` : "__openjii_reading_item";
    return `LATERAL VIEW ${generator}(${quote(name)}) __openjii_reading_items AS ${aliases}`;
  };
  const branches = timedColumns.map(({ name, time, value }) => {
    const fields = [
      ...projection,
      `${literal(name)} AS ${quote(READING_SERIES)}`,
      `${number(time)} AS ${quote(READING_TIME)}`,
      `${number(value)} AS ${quote(READING_VALUE)}`,
    ];
    if (capped) fields.push(position);
    return `SELECT ${fields.join(", ")} FROM __openjii_reading_rows ${explode(name)} WHERE ${number(time)} IS NOT NULL`;
  });
  if (lists.includeRows) {
    const fields = [
      ...projection,
      `'' AS ${quote(READING_SERIES)}`,
      `CAST(NULL AS ${double}) AS ${quote(READING_TIME)}`,
      `CAST(NULL AS ${double}) AS ${quote(READING_VALUE)}`,
    ];
    if (capped) fields.push(`0 AS ${position}`);
    branches.unshift(`SELECT ${fields.join(", ")} FROM __openjii_reading_rows`);
  }
  // The parent query already applies experiment policy, chart filters and dashboard filters.
  const sql = [
    `WITH __openjii_reading_rows AS (${query.sql})`,
    `SELECT ${output.join(", ")} FROM (${branches.join(" UNION ALL ")}) __openjii_reading_points`,
    ...(limit === undefined ? [] : [`ORDER BY ${order.join(", ")}`, `LIMIT ${limit}`]),
  ].join("\n");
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
