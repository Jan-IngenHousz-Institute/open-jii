import { aggregateKind } from "./experiment-data.schema.ts";
import type { ExperimentAggregationItem, ExperimentGroupByItem } from "./experiment-data.schema.ts";

type GroupKey = ExperimentGroupByItem & { alias?: string };

/** The column a grouping key or an aggregate comes back as, usable as a sort key. */
export function aggregationOutputName(item: ExperimentAggregationItem | GroupKey): string {
  if (!("function" in item)) {
    if (item.timeBucket) return `${item.column}_${item.timeBucket}`;
    return item.alias ?? (item.widthBucket ? `${item.column}_bucket` : item.column);
  }
  if (item.alias !== undefined) return item.alias;
  if (item.function === "corr") return `${item.column}_corr_${item.secondColumn ?? ""}`;
  const isRowCount = item.column === "*" && aggregateKind(item.function) !== "rowWindow";
  return `${isRowCount ? "count" : item.column}_${item.function}`;
}
