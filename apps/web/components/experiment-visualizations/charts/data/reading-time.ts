import { EPOCH_TIME_BOUNDS } from "@repo/api/domains/experiment/data/experiment-data.schema";

export type TimeScale = "date" | "linear" | "mixed";

export function normalizeTimestamp(time: string): string | null {
  const calendar = time.slice(0, 10);
  const day = new Date(calendar);
  if (!Number.isFinite(day.getTime())) return null;
  const isoDay = day.toISOString();
  // Date rolls impossible days into the next month.
  if (!isoDay.startsWith(calendar)) return null;
  if (time.length === calendar.length) return isoDay;

  // Text cells can carry a one-digit hour, which Plotly draws but Date does not parse.
  const dateTime = time.replace(" ", "T").replace(/T(\d):/, "T0$1:");
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(dateTime);
  const instant = new Date(hasZone ? dateTime : `${dateTime}Z`);
  if (!Number.isFinite(instant.getTime())) return null;
  const utc = instant.toISOString();
  // Zone conversion changes the clock, while the fractional second stays the same.
  const fraction = /\.\d+/.exec(time)?.[0];
  return fraction ? `${utc.slice(0, -5)}${fraction}Z` : utc;
}

export function isEpochTime(time: number): boolean {
  return time >= EPOCH_TIME_BOUNDS.min && time <= EPOCH_TIME_BOUNDS.max;
}

/** Strings have already been validated and normalised to UTC. */
export function readingTimeScale(
  times: Iterable<number | string | null>,
  empty: "linear" | "date" = "linear",
): TimeScale {
  let hasElapsed = false;
  let hasAbsolute = false;
  for (const time of times) {
    if (time === null || (typeof time === "number" && !Number.isFinite(time))) continue;
    if (typeof time === "string" || isEpochTime(time)) {
      hasAbsolute = true;
    } else {
      hasElapsed = true;
    }
    if (hasElapsed && hasAbsolute) return "mixed";
  }
  return hasAbsolute ? "date" : hasElapsed ? "linear" : empty;
}
