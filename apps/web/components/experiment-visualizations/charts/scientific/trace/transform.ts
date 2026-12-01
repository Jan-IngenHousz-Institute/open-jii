import { detectAxisType } from "@repo/ui/components/charts/utils";

type Time = number | string | null;
type TimeScale = "date" | "linear" | "mixed";

const FIRST_EPOCH_TIME = Date.UTC(2000, 0, 1);
const LAST_PLOTLY_DATE = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
export const TRACE_MAX_CURVES = 4_000;
export const TRACE_MAX_SAMPLES = 100_000;

export interface TraceCurve {
  x: Time[];
  y: (number | null)[];
  rowIndex: number;
  utcTimes?: (string | undefined)[];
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

function normalizeTimestamp(time: string): string | null {
  const calendar = time.slice(0, 10);
  const day = new Date(calendar);
  if (!Number.isFinite(day.getTime())) return null;
  const isoDay = day.toISOString();
  // Date rolls impossible days into the next month.
  if (!isoDay.startsWith(calendar)) return null;
  if (time.length === calendar.length) return isoDay;

  const dateTime = time.replace(" ", "T");
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(dateTime);
  const instant = new Date(hasZone ? dateTime : `${dateTime}Z`);
  if (!Number.isFinite(instant.getTime())) return null;
  const utc = instant.toISOString();
  // Zone conversion changes the clock, while the fractional second stays the same.
  const fraction = /\.\d+/.exec(time)?.[0];
  return fraction ? `${utc.slice(0, -5)}${fraction}Z` : utc;
}

function separateTime(value: unknown): Time {
  const numeric = finiteNumber(value);
  if (numeric !== null) return numeric;
  return typeof value === "string" && detectAxisType([value]) === "date"
    ? normalizeTimestamp(value)
    : null;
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
  const timeScale = hasPairedValues || timesColumn ? traceTimeScale(curves) : "linear";
  if (timeScale !== "linear") normalizeTraceTimes(curves, timeScale);
  const xAxisType: "date" | "linear" = timeScale === "date" ? "date" : "linear";
  return {
    curves,
    hasPairedValues,
    hasMixedTimes: timeScale === "mixed",
    xAxisType,
    skippedRows: unreadableRows + Math.min(embedded.drawableRows, numeric.drawableRows),
    omittedCurves: drawableRows - curves.length,
  };
}

function isEpochTime(time: number): boolean {
  return time >= FIRST_EPOCH_TIME && time <= LAST_PLOTLY_DATE;
}

function traceTimeScale(curves: TraceCurve[]): TimeScale {
  let hasElapsed = false;
  let hasAbsolute = false;
  for (const { x } of curves) {
    for (const time of x) {
      if (time === null) continue;
      if (typeof time === "string" || isEpochTime(time)) {
        hasAbsolute = true;
      } else {
        hasElapsed = true;
      }
      if (hasElapsed && hasAbsolute) return "mixed";
    }
  }
  return hasAbsolute ? "date" : "linear";
}

function normalizeTraceTimes(curves: TraceCurve[], timeScale: "date" | "mixed") {
  for (const curve of curves) {
    const { x } = curve;
    const utcTimes: TraceCurve["utcTimes"] = timeScale === "mixed" ? [] : undefined;
    for (const [index, time] of x.entries()) {
      if (time === null || (typeof time === "number" && !isEpochTime(time))) continue;
      if (utcTimes) {
        const milliseconds = typeof time === "string" ? Date.parse(time) : time;
        utcTimes[index] = new Date(milliseconds).toISOString();
        x[index] = milliseconds;
      } else if (typeof time === "number") {
        x[index] = new Date(time).toISOString();
      }
    }
    if (utcTimes?.length) curve.utcTimes = utcTimes;
  }
}
