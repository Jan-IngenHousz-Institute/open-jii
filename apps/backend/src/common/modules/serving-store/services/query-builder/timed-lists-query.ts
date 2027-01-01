import {
  EPOCH_TIME_BOUNDS,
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
  const { lists, context, includeRows, ordering, orderType, parentTime, limit } = read;
  const items = lists.map(({ name, time, value }) => {
    const fields = limit === undefined ? [time] : [time, value];
    const tuple = fields.map((field) => `${field} Nullable(Float64)`).join(", ");
    const raw = `ifNull(${builder.quoteName(name)}, '[]')`;
    const pairs = `JSONExtract(${raw}, 'Array(Tuple(${tuple}))')`;
    // A named tuple also accepts positional arrays. Only a second '[' can introduce one.
    const keys = fields.map((field) => `m['${field}']`).join(", ");
    const named = `arrayMap(m -> tuple(${keys}), JSONExtract(${raw}, 'Array(Map(String, Nullable(Float64)))'))`;
    return { name, array: `if(position(${raw}, '[', 2) > 0, ${named}, ${pairs})` };
  });
  const from = `FROM (${query.sql}) AS __openjii_reading_rows`;
  if (limit === undefined) {
    const sizes = items.map(({ array }) => `arrayCount(p -> isFinite(p.1), ${array})`);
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
      `arrayFilter(p -> isFinite(p.2), arrayMap((p, i) -> tuple(${index + 1}, p.1, p.2, i), ${array}, arrayEnumerate(${array})))`,
  );
  if (includeRows) {
    let time = "NULL";
    if (parentTime === "temporal") {
      time = `toFloat64(toUnixTimestamp64Milli(toDateTime64(${READING_ORDER}.1, 3, 'UTC')))`;
    } else if (parentTime === "numeric") {
      const value = `toFloat64(${READING_ORDER}.1)`;
      const { min, max } = EPOCH_TIME_BOUNDS;
      // Infinity sorts untimed parents ahead of every finite reading without changing the output.
      time = `multiIf(isNull(${value}) OR isNaN(${value}), NULL, ${value} BETWEEN ${min} AND ${max}, ${value}, inf)`;
    }
    arrays.unshift(`[tuple(0, ${time}, NULL, toUInt32(0))]`);
  }
  const point = "__openjii_reading_point";
  const fields = [
    ...context.map((name) => builder.quoteName(name)),
    `[${series.join(",")}][${point}.1+1] AS ${READING_SERIES}`,
    `if(${point}.1=0,NULL,${point}.2) AS ${READING_TIME}`,
    `${point}.3 AS ${READING_VALUE}`,
  ];
  if (read.parentKey) {
    const key = parentTime === "temporal" ? `${point}.2` : `toFloat64(${READING_ORDER}.1)`;
    fields.push(`if(${point}.1=0,${key},NULL) AS ${read.parentKey}`);
  }
  const order = [`${point}.2 DESC NULLS ${parentTime ? "LAST" : "FIRST"}`, `${point}.1 DESC`];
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
      ...(read.parentKey ? [{ name: read.parentKey, type: "DOUBLE" }] : []),
    ],
  };
}
