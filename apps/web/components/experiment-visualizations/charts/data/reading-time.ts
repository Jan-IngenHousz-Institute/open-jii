export type TimeScale = "date" | "linear" | "mixed";

const FIRST_EPOCH_TIME = Date.UTC(2000, 0, 1);
const LAST_PLOTLY_DATE = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

export function normalizeTimestamp(time: string): string | null {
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

export function isEpochTime(time: number): boolean {
  return time >= FIRST_EPOCH_TIME && time <= LAST_PLOTLY_DATE;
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
