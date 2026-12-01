import { detectAxisType } from "@repo/ui/components/charts/utils";

type Time = number | string | null;

const FIRST_EPOCH_TIME = Date.UTC(2000, 0, 1);
const LAST_PLOTLY_DATE = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

interface Curve {
  x: Time[];
  y: (number | null)[];
  rowIndex: number;
  mode: "lines" | "markers";
}

function parseArray(cell: unknown): unknown[] {
  if (typeof cell === "string") {
    try {
      cell = JSON.parse(cell);
    } catch {
      return [];
    }
  }
  return Array.isArray(cell) ? cell : [];
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "string" && value.trim() !== "") value = Number(value);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isTimeValuePair(point: unknown): point is { t: unknown; v: unknown } {
  return typeof point === "object" && point !== null && "t" in point && "v" in point;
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
  const parsed = rows.map((row) => {
    const values = parseArray(row[valuesColumn]);
    return { values, paired: values.some(isTimeValuePair) };
  });
  const hasPairedValues = parsed.some(({ paired }) => paired);
  const curves: Curve[] = [];
  let hasDate = false;
  let allEmbeddedTimesLookAbsolute = hasPairedValues;

  for (const [rowIndex, { values, paired }] of parsed.entries()) {
    if (hasPairedValues && !paired) continue;
    const times =
      !paired && timesColumn
        ? timesColumn === valuesColumn
          ? values
          : parseArray(rows[rowIndex]?.[timesColumn])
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
        if (isTimeValuePair(sample)) {
          time = finiteNumber(sample.t);
          value = finiteNumber(sample.v);
          if (time !== null && (time < FIRST_EPOCH_TIME || time > LAST_PLOTLY_DATE)) {
            allEmbeddedTimesLookAbsolute = false;
          }
        }
      } else {
        time = times ? separateTime(times[index]) : index;
        value = finiteNumber(sample);
      }

      const hasSample = time !== null && value !== null;
      hasDate ||= hasSample && typeof time === "string";
      hasPoint ||= hasSample;
      hasSegment ||= previousPoint && hasSample;
      previousPoint = hasSample;
      x.push(time);
      y.push(time === null ? null : value);
    }

    if (hasPoint) curves.push({ x, y, rowIndex, mode: hasSegment ? "lines" : "markers" });
  }

  if (allEmbeddedTimesLookAbsolute) {
    for (const curve of curves) {
      curve.x = curve.x.map((time) =>
        typeof time === "number" ? new Date(time).toISOString() : time,
      );
    }
  }
  return {
    curves,
    hasPairedValues,
    xAxisType: hasDate || allEmbeddedTimesLookAbsolute ? "date" : "linear",
  } as const;
}
