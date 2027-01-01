import {
  READING_SERIES,
  READING_TIME,
  READING_VALUE,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentTimedLists } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { getColumnKind, isStringType } from "@repo/api/transforms/column-type-utils";
import type { CartesianSeries } from "@repo/ui/components/charts/cartesian-chart";

import type { ChartFormConfig } from "../chart-config";
import { coerceCell } from "../data/cell-coercion";
import { isEpochTime, normalizeTimestamp, readingTimeScale } from "../data/reading-time";
import type { TimeScale } from "../data/reading-time";

export type ReadingAxis = TimeScale | "log";

export interface ResolvedReadingAxis {
  axis: ReadingAxis | null;
  needsTimestamp?: boolean;
  parentX?: "numeric" | "text";
}

function* drawableTimes(rows: Record<string, unknown>[], columns: string[]) {
  const selected = new Set(columns);
  for (const row of rows) {
    const tag = row[READING_SERIES];
    if (typeof tag !== "string" || !selected.has(tag)) continue;
    const time = coerceCell(row[READING_TIME]);
    if (typeof time === "number" && Number.isFinite(coerceCell(row[READING_VALUE]))) yield time;
  }
}

export function resolveReadingAxis(
  rows: Record<string, unknown>[],
  lists: ExperimentTimedLists | undefined,
  savedType: ChartFormConfig["xAxisType"],
  xColumn: string | undefined,
  xColumnType?: string,
): ResolvedReadingAxis {
  if (!lists) return { axis: null };
  const times = drawableTimes(rows, lists.columns);
  if (!lists.includeRows) {
    const scale = readingTimeScale(times);
    return { axis: scale !== "mixed" && savedType === "log" ? "log" : scale };
  }

  const timestampAxis = () => (readingTimeScale(times, "date") === "date" ? "date" : "mixed");
  const kind = getColumnKind(xColumnType);
  if (kind !== "temporal") {
    const first = xColumn && rows.find((row) => row[xColumn] != null)?.[xColumn];
    const numeric = kind === "numeric" || (!kind && typeof coerceCell(first) === "number");
    const epoch =
      xColumn &&
      numeric &&
      isEpochTime(Number(first)) &&
      rows.every(
        (row) =>
          row[READING_SERIES] !== "" || row[xColumn] == null || isEpochTime(Number(row[xColumn])),
      );
    const timestamp =
      (!kind || (savedType === "date" && isStringType(xColumnType))) &&
      typeof first === "string" &&
      normalizeTimestamp(first) !== null;
    if (epoch && savedType !== "date") return { axis: null };
    if (xColumn && savedType === "date" && !epoch) {
      if (numeric) return { axis: "mixed", parentX: "numeric", needsTimestamp: true };
      return { axis: timestampAxis(), parentX: "text", needsTimestamp: !timestamp };
    }
    if (!epoch && !timestamp)
      return { axis: null, needsTimestamp: readingTimeScale(times) !== "linear" };
  }
  return { axis: timestampAxis() };
}

export function readingX(
  raw: unknown,
  timed: boolean,
  { axis: scale, parentX }: ResolvedReadingAxis,
): number | string | null {
  const value = coerceCell(raw);
  if (!timed && typeof value === "string") {
    const utc = normalizeTimestamp(value);
    return utc && scale === "mixed" ? Date.parse(utc) : utc;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (!timed && parentX === "text") return null;
  if (scale !== "date" && (timed || parentX === "numeric")) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return scale === "date" ? date.toISOString() : value;
}

export function readingHover(
  series: CartesianSeries,
  { axis: scale, parentX }: ResolvedReadingAxis,
  timed: boolean,
): CartesianSeries {
  if (scale !== "mixed" && !(scale === "date" && timed)) return series;
  const customdata =
    scale === "date"
      ? series.x
      : series.x.map((x) =>
          typeof x === "number" && ((!timed && parentX !== "numeric") || isEpochTime(x))
            ? new Date(x).toISOString()
            : x,
        );
  return {
    ...series,
    customdata,
    hovertemplate: "(%{customdata}, %{y})" + (series.text ? "<br>%{text}" : ""),
  };
}
