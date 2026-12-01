import { detectAxisType } from "@repo/ui/components/charts/utils";

type Time = number | string | null;

const FIRST_EPOCH_TIME = Date.UTC(2000, 0, 1);
const LAST_PLOTLY_DATE = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
export const TRACE_MAX_CURVES = 4_000;
export const TRACE_MAX_SAMPLES = 100_000;

export interface TraceCurve {
  x: Time[];
  y: (number | null)[];
  rowIndex: number;
}

interface CurveGroup {
  curves: TraceCurve[];
  sampleCount: number;
  drawableRows: number;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseArray(cell: unknown): unknown[] {
  const values = typeof cell === "string" ? parseJson(cell) : cell;
  return Array.isArray(values) ? values : [];
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "string" && value.trimStart().startsWith('"')) value = parseJson(value);
  if (typeof value === "string" && value.trim() !== "") value = Number(value);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readPair(sample: unknown) {
  const point =
    typeof sample === "string" && sample.trimStart().startsWith("{") ? parseJson(sample) : sample;
  if (typeof point !== "object" || point === null) return null;
  const time = finiteNumber("t" in point ? point.t : "T" in point ? point.T : undefined);
  const value = finiteNumber("v" in point ? point.v : "V" in point ? point.V : undefined);
  return time !== null && value !== null ? { time, value } : null;
}

function separateTime(value: unknown): Time {
  const numeric = finiteNumber(value);
  if (numeric !== null) return numeric;
  if (
    typeof value === "string" &&
    detectAxisType([value]) === "date" &&
    Number.isFinite(Date.parse(value))
  ) {
    return value;
  }
  return null;
}

export function transformTraceRows(
  rows: Record<string, unknown>[],
  valuesColumn: string,
  timesColumn: string | undefined,
) {
  const numeric: CurveGroup = { curves: [], sampleCount: 0, drawableRows: 0 };
  const embedded: CurveGroup = { curves: [], sampleCount: 0, drawableRows: 0 };
  let unreadableRows = 0;

  for (const [rowIndex, row] of rows.entries()) {
    const values = parseArray(row[valuesColumn]);
    const paired = values.some((sample) => readPair(sample) !== null);
    const times =
      !paired && timesColumn
        ? timesColumn === valuesColumn
          ? values
          : parseArray(row[timesColumn])
        : undefined;
    const length = times ? Math.min(values.length, times.length) : values.length;
    const group = paired ? embedded : numeric;
    const fitsBudget =
      group.curves.length < TRACE_MAX_CURVES && group.sampleCount + length <= TRACE_MAX_SAMPLES;
    const x: Time[] = [];
    const y: (number | null)[] = [];
    let hasPoint = false;

    for (let index = 0; index < length; index++) {
      const sample = values[index];
      let time: Time = null;
      let value: number | null = null;
      if (paired) {
        const point = readPair(sample);
        if (point) {
          time = point.time;
          value = point.value;
        }
      } else {
        time = times ? separateTime(times[index]) : index;
        value = finiteNumber(sample);
      }

      const hasSample = time !== null && value !== null;
      hasPoint ||= hasSample;
      // Count late rows for shape selection without keeping any more samples in memory.
      if (!fitsBudget) {
        if (hasPoint) break;
        continue;
      }
      x.push(hasSample || (!paired && !times) ? time : null);
      y.push(time === null ? null : value);
    }

    if (!hasPoint) {
      unreadableRows++;
      continue;
    }
    group.drawableRows++;
    if (fitsBudget) {
      group.curves.push({ x, y, rowIndex });
      group.sampleCount += length;
    }
  }

  const hasPairedValues =
    embedded.drawableRows > 0 && embedded.drawableRows >= numeric.drawableRows;
  const { curves, drawableRows } = hasPairedValues ? embedded : numeric;
  const xAxisType = traceAxisType(curves, hasPairedValues || Boolean(timesColumn));
  if (xAxisType === "date") {
    for (const curve of curves) {
      curve.x = curve.x.map((time) =>
        typeof time === "number" && isEpochTime(time) ? new Date(time).toISOString() : time,
      );
    }
  }
  return {
    curves,
    hasPairedValues,
    xAxisType,
    skippedRows: unreadableRows + Math.min(embedded.drawableRows, numeric.drawableRows),
    omittedCurves: drawableRows - curves.length,
  };
}

function isEpochTime(time: number): boolean {
  return time >= FIRST_EPOCH_TIME && time <= LAST_PLOTLY_DATE;
}

function traceAxisType(curves: TraceCurve[], usesTimes: boolean): "date" | "linear" {
  if (!usesTimes || curves.length === 0) return "linear";
  let allNumbersLookAbsolute = true;
  for (const curve of curves) {
    for (const time of curve.x) {
      if (typeof time === "string") return "date";
      if (time !== null && !isEpochTime(time)) allNumbersLookAbsolute = false;
    }
  }
  return allNumbersLookAbsolute ? "date" : "linear";
}
