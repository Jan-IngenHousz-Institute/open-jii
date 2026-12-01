import { detectAxisType } from "@repo/ui/components/charts/utils";

type Time = number | string | null;

const FIRST_EPOCH_TIME = Date.UTC(2000, 0, 1);
const LAST_PLOTLY_DATE = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
export const TRACE_MARKER_SIZE = 5;

interface Curve {
  x: Time[];
  y: (number | null)[];
  rowIndex: number;
  mode: "lines" | "markers" | "lines+markers";
  markerSizes?: number[];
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
  const numericCurves: Curve[] = [];
  const pairedCurves: Curve[] = [];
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
    const x: Time[] = [];
    const y: (number | null)[] = [];
    let hasPoint = false;
    let hasSegment = false;
    let previousPoint = false;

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
      hasSegment ||= previousPoint && hasSample;
      previousPoint = hasSample;
      x.push(hasSample || (!paired && !times) ? time : null);
      y.push(time === null ? null : value);
    }

    if (hasPoint) {
      const { mode, markerSizes } = traceMarkers(y, hasSegment);
      const curves = paired ? pairedCurves : numericCurves;
      curves.push({ x, y, rowIndex, mode, markerSizes });
    } else {
      unreadableRows++;
    }
  }

  const hasPairedValues = pairedCurves.length > 0 && pairedCurves.length >= numericCurves.length;
  const curves = hasPairedValues ? pairedCurves : numericCurves;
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
    skippedRows: unreadableRows + Math.min(pairedCurves.length, numericCurves.length),
  };
}

function isEpochTime(time: number): boolean {
  return time >= FIRST_EPOCH_TIME && time <= LAST_PLOTLY_DATE;
}

function traceAxisType(curves: Curve[], usesTimes: boolean): "date" | "linear" {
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

function traceMarkers(
  y: (number | null)[],
  hasSegment: boolean,
): Pick<Curve, "mode" | "markerSizes"> {
  if (!hasSegment) return { mode: "markers" };
  if (!y.includes(null)) return { mode: "lines" };
  const sizes = y.map((value, index) => {
    const isolated =
      value !== null &&
      (index === 0 || y[index - 1] === null) &&
      (index === y.length - 1 || y[index + 1] === null);
    return isolated ? TRACE_MARKER_SIZE : 0;
  });
  return sizes.some((size) => size > 0)
    ? { mode: "lines+markers", markerSizes: sizes }
    : { mode: "lines" };
}
