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
import { timestampExpression } from "./expressions/time";
import { SqlQueryBuilder } from "./query-builder.base";

export function warehouseTimedListsQuery(query: TableQuery, read: TimedListRead): TableQuery {
  const builder = new SqlQueryBuilder();
  const { lists, context, includeRows, ordering, orderType, parentTime, limit } = read;
  const finite = (time: string) => `abs(${time}) < double('Infinity')`;
  const items = lists.map(({ name, time, value }) => ({
    series: builder.escapeValue(name),
    array: `coalesce(${builder.quoteName(name)}, array())`,
    time: `try_cast(p.${builder.quoteName(time)} AS DOUBLE)`,
    value: `try_cast(p.${builder.quoteName(value)} AS DOUBLE)`,
  }));
  const from = `FROM (${query.sql}) AS __openjii_reading_rows`;
  if (limit === undefined) {
    const sizes = items.map(({ array, time }) => `size(filter(${array}, p -> ${finite(time)}))`);
    if (includeRows) sizes.push("1");
    return { ...query, sql: `SELECT coalesce(sum(${sizes.join(" + ")}), 0) AS total ${from}` };
  }

  const arrays = items.map(
    ({ series, array, time, value }) =>
      `filter(transform(${array}, (p, i) -> struct(${series} AS series, ${time} AS t, ${value} AS v, i AS pos)), point -> ${finite("point.t")})`,
  );
  if (includeRows)
    arrays.unshift(
      "array(struct('' AS series, CAST(NULL AS DOUBLE) AS t, CAST(NULL AS DOUBLE) AS v, 0 AS pos))",
    );
  const point = "__openjii_reading_point";
  const fields = [
    ...context.map((name) => builder.quoteName(name)),
    `${point}.series AS ${READING_SERIES}`,
    `${point}.t AS ${READING_TIME}`,
    `${point}.v AS ${READING_VALUE}`,
  ];
  let time = `${point}.t`;
  const x = `${READING_ORDER}.value`;
  if (parentTime === "temporal" && orderType) {
    const value = `unix_millis(${timestampExpression(x, orderType)})`;
    if (read.parentKey)
      fields.push(`if(${point}.series = '', CAST(${value} AS DOUBLE), NULL) AS ${read.parentKey}`);
    time = `if(${point}.series = '', ${value}, ${time})`;
  } else if (parentTime === "numeric") {
    const value = `CAST(${x} AS DOUBLE)`;
    if (read.parentKey)
      fields.push(`if(${point}.series = '', ${value}, NULL) AS ${read.parentKey}`);
    const { min, max } = EPOCH_TIME_BOUNDS;
    // Infinity sorts untimed parents ahead of every finite reading without changing the output.
    time = [
      `CASE WHEN ${point}.series != '' THEN ${time}`,
      `WHEN ${value} IS NULL OR isnan(${value}) THEN NULL`,
      `WHEN ${value} BETWEEN ${min} AND ${max} THEN ${value}`,
      "ELSE double('Infinity') END",
    ].join(" ");
  }
  const order = [`${time} DESC NULLS ${parentTime ? "LAST" : "FIRST"}`, `${point}.series DESC`];
  if (ordering) order.push(builder.reverseProjectedOrdering(ordering, READING_ORDER));
  order.push(`${point}.pos DESC`);
  if (!ordering?.rowId && ordering?.column !== "id") order.push(`${point}.v DESC NULLS FIRST`);
  return {
    ...query,
    sql: [
      `SELECT ${fields.join(", ")}`,
      from,
      `LATERAL VIEW EXPLODE(concat(${arrays.join(", ")})) __openjii_reading_items AS ${point}`,
      `ORDER BY ${order.join(", ")}`,
      `LIMIT ${limit}`,
    ].join("\n"),
  };
}
