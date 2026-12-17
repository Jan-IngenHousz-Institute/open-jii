const PAUSE_DEFAULT_MS = 60 * 1000;
const PAUSE_MIN_MS = 30 * 1000;
const PAUSE_MAX_MS = 5 * 60 * 1000;

/** How long a 429 pauses an outside service: its `Retry-After` in seconds or as a date, bounded. */
export function retryAfterPauseMs(retryAfter: unknown, now: number): number {
  let ms = PAUSE_DEFAULT_MS;
  const value = typeof retryAfter === "string" ? retryAfter.trim() : "";
  if (/^\d+$/.test(value)) {
    ms = Number(value) * 1000;
  } else if (value !== "") {
    const at = Date.parse(value);
    if (!Number.isNaN(at)) ms = at - now;
  }
  return Math.min(PAUSE_MAX_MS, Math.max(PAUSE_MIN_MS, ms));
}
