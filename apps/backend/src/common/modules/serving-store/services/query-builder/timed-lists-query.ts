import {
  READING_SERIES,
  READING_TIME,
  READING_VALUE,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { READING_ORDER } from "../../../../../experiments/core/ports/experiment-table-reads.port";
import type {
  TableQuery,
  TimedListRead,
} from "../../../../../experiments/core/ports/experiment-table-reads.port";
import { StoreQueryBuilder } from "./store-query-builder";

export function storeTimedListsQuery(query: TableQuery, read: TimedListRead): TableQuery {
  const builder = new StoreQueryBuilder();
  const { lists, context, includeRows, ordering, orderType, parentHasTime, limit } = read;
  const items = lists.map(({ name, time, value }) => {
    const fields = limit === undefined ? [time] : [time, value];
    const tuple = fields.map((field) => `${field} Nullable(Float64)`).join(", ");
    return {
      name,
      array: `JSONExtract(ifNull(${builder.quoteName(name)}, '[]'), 'Array(Tuple(${tuple}))')`,
    };
  });
  const from = `FROM (${query.sql}) AS __openjii_reading_rows`;
  if (limit === undefined) {
    const sizes = items.map(({ array }) => `arrayCount(p -> isNotNull(p.1), ${array})`);
    if (includeRows) sizes.push("1");
    return {
      ...query,
      sql: `SELECT toString(sum(${sizes.join(" + ")})) AS total ${from}`,
      columns: [{ name: "total", type: "BIGINT" }],
    };
  }
  // Carry a byte through expansion and sorting instead of repeating a list name on every point.
  // ClickHouse compares strings by their UTF-8 bytes. Zero is the parent row.
  items.sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)));
  const series = ["''", ...items.map((item) => builder.escapeValue(item.name))];
  const arrays = items.map(
    ({ array }, index) =>
      `arrayFilter(p -> isNotNull(p.2), arrayMap((p, i) -> tuple(${index + 1}, p.1, p.2, i), ${array}, arrayEnumerate(${array})))`,
  );
  if (includeRows) {
    const time = parentHasTime
      ? `toFloat64(toUnixTimestamp64Milli(toDateTime64(${READING_ORDER}.1, 3, 'UTC')))`
      : "NULL";
    arrays.unshift(`[tuple(0, ${time}, NULL, toUInt32(0))]`);
  }
  const point = "__openjii_reading_point";
  const fields = [
    ...context.map((name) => builder.quoteName(name)),
    `[${series.join(",")}][${point}.1+1] AS ${READING_SERIES}`,
    `if(${point}.1=0,NULL,${point}.2) AS ${READING_TIME}`,
    `${point}.3 AS ${READING_VALUE}`,
  ];
  const order = [`${point}.2 DESC NULLS ${parentHasTime ? "LAST" : "FIRST"}`, `${point}.1 DESC`];
  if (ordering) order.push(builder.reverseProjectedOrdering(ordering, READING_ORDER, orderType));
  order.push(`${point}.4 DESC`);
  if (!ordering?.rowId && ordering?.column !== "id")
    order.push(`${READING_VALUE} DESC NULLS FIRST`);
  return {
    ...query,
    sql: [
      `SELECT ${fields.join(", ")}`,
      from,
      `ARRAY JOIN arrayConcat(${arrays.join(", ")}) AS ${point}`,
      `ORDER BY ${order.join(", ")}`,
      `LIMIT ${limit}`,
    ].join("\n"),
    columns: [
      ...query.columns.filter((column) => context.includes(column.name)),
      { name: READING_SERIES, type: "STRING" },
      { name: READING_TIME, type: "DOUBLE" },
      { name: READING_VALUE, type: "DOUBLE" },
    ],
  };
}
