import type { MeasurementItem } from "~/features/recent-measurements/hooks/use-all-measurements";

import { sunWindow } from "@repo/sun";
import type { SunDay } from "@repo/sun";

export const MINUTE = 60_000;
/** Room on the line beside a moment that lies outside daylight. */
const MARGIN = 20 * MINUTE;

export function toMinute(time: number) {
  return Math.floor(time / MINUTE) * MINUTE;
}

/** Local time on this phone. */
export function clock(time: number) {
  const date = new Date(time);
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
}

export function localNoon(time: number) {
  return new Date(time).setHours(12, 0, 0, 0);
}

export function readingTimes(readings: readonly MeasurementItem[]) {
  return readings.map((reading) => ({
    reading,
    time: toMinute(new Date(reading.timestamp).getTime()),
  }));
}

type TimedReading = ReturnType<typeof readingTimes>[number];

/** Daylight, wider when now or a reading lies outside it. It may start or end on another date. */
export function dayWindow(day: SunDay, rows: readonly TimedReading[], now: number) {
  let { from, to } = sunWindow(day);
  for (const time of [now, ...rows.map((row) => row.time)]) {
    if (time - MARGIN < from) from = time - MARGIN;
    if (time + MARGIN > to) to = time + MARGIN;
  }
  return { from, to };
}

export function summaryAt(rows: readonly TimedReading[], until: number | null) {
  let uploaded = 0;
  let count = 0;
  let last: TimedReading | undefined;
  for (const row of rows) {
    if (until !== null && (!Number.isFinite(row.time) || row.time > until)) continue;
    if (row.reading.status === "successful") uploaded++;
    count++;
    if (!last || Number.isFinite(row.time)) last = row;
  }
  return { count, uploaded, notUploaded: count - uploaded, last };
}

// Keep simultaneous saves distinct. Reserve enough space to the right for the
// remaining readings, even if the whole batch arrived in the last minute.
export function positionReadings(
  allRows: readonly TimedReading[],
  from: number,
  to: number,
  width: number,
) {
  // Legacy rows with an unreadable timestamp still count in Recent and today's total.
  const rows = allRows.filter(({ time }) => Number.isFinite(time));
  const columns = Math.max(2, Math.floor(width / 9) + 1);
  const depth = Math.max(7, Math.ceil(200 / columns));
  const capacity = columns * depth;
  const stride = Math.max(1, Math.ceil(rows.length / capacity));
  const points: { ids: string[]; time: number; uploaded: boolean; x: number; level: number }[] = [];
  let previous = -1;
  for (let i = 0; i < rows.length; i += stride) {
    const group = rows.slice(i, i + stride);
    const row = group[group.length - 1];
    const column = Math.round(((row.time - from) / (to - from)) * (columns - 1));
    const remaining = Math.ceil((rows.length - i) / stride);
    const slot = Math.min(capacity - remaining, Math.max(previous + 1, column * depth));
    previous = slot;
    points.push({
      ids: group.map(({ reading }) => reading.id),
      time: row.time,
      uploaded: group.every(({ reading }) => reading.status === "successful"),
      x: Math.floor(slot / depth) / (columns - 1),
      level: slot % depth,
    });
  }
  return points;
}

/** The picture for this stage of the day, and how much of the next one lies over it. */
export function cropPair(stages: readonly number[], stage: number) {
  "worklet";
  let first = 0;
  while (first < stages.length - 1 && stages[first + 1] <= stage) first++;
  if (first === stages.length - 1 || stage <= stages[first]) return { first, mix: 0 };
  const part = (stage - stages[first]) / (stages[first + 1] - stages[first]);
  const t = Math.max(0, Math.min(1, (part - 0.25) / 0.5));
  return { first, mix: t * t * (3 - 2 * t) };
}

/** A picture that is not decoded yet leaves the nearest decoded one in view, so the field never blinks. */
export function cropOpacity(
  index: number,
  { first, mix }: ReturnType<typeof cropPair>,
  loaded: readonly number[],
) {
  "worklet";
  let base = -1;
  for (const n of loaded) if (base < 0 || Math.abs(n - first) < Math.abs(base - first)) base = n;
  if (index === base) return 1;
  return index === first + 1 && base === first && loaded.includes(index) ? mix : 0;
}
