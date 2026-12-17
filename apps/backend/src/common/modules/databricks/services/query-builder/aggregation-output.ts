import { aggregateKind } from "@repo/api/domains/experiment/data/experiment-data.schema";

import type { AggregateExpression, GroupByExpression } from "./query-builder.types";

/** The name projected by either SQL dialect, usable as an aggregate sort key. */
export function aggregationOutputName(item: AggregateExpression | GroupByExpression): string {
  if (!("function" in item)) {
    if (item.timeBucket) return `${item.column}_${item.timeBucket}`;
    return item.alias ?? (item.widthBucket ? `${item.column}_bucket` : item.column);
  }
  if (item.alias !== undefined) return item.alias;
  if (item.function === "corr") return `${item.column}_corr_${item.secondColumn ?? ""}`;
  const isRowCount = item.column === "*" && aggregateKind(item.function) !== "rowWindow";
  return `${isRowCount ? "count" : item.column}_${item.function}`;
}
