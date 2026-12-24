import data from "./barley-reading.json";

/**
 * One recorded flash on one barley leaf, and the hourly means of the eight days around it. Both are
 * the published data behind the first two plots on openjii.org/plots; the numbers here are worked
 * out from them, never typed in.
 */
const readings = data.readings.map(([seconds, glow]) => ({ seconds, glow }));

// During the flash the sensor reads ten times faster than before and after it.
const fast = readings.flatMap(({ seconds }, index) =>
  index > 0 && seconds - readings[index - 1].seconds < 0.02 ? [index] : [],
);
const before = readings.slice(0, fast[0] - 1);
const flashStart = readings[fast[0] - 1].seconds;
const flashEnd = readings[fast[fast.length - 1]].seconds;
const steady = before.slice(-10).reduce((sum, { glow }) => sum + glow, 0) / 10;
const brightest = Math.max(...readings.map(({ glow }) => glow));

export const reading = {
  steady,
  brightest,
  psiiYield: (brightest - steady) / brightest,
  flashes: data.flashes,
};

const TRACE = { width: 640, height: 200, top: 0.36 };
const span = readings[readings.length - 1].seconds;
const traceX = (seconds: number) => (seconds / span) * TRACE.width;
const traceY = (glow: number) => TRACE.height - (glow / TRACE.top) * TRACE.height;
const traceLine = (part: typeof readings) =>
  part
    .map(
      ({ seconds, glow }, i) =>
        `${i ? "L" : "M"}${traceX(seconds).toFixed(1)} ${traceY(glow).toFixed(1)}`,
    )
    .join("");

export const trace = {
  ...TRACE,
  before: traceLine(before),
  after: traceLine(readings.slice(before.length - 1)),
  flashX: traceX(flashStart),
  flashWidth: traceX(flashEnd) - traceX(flashStart),
  /** The last reading before the flash. */
  waitX: traceX(before[before.length - 1].seconds),
  steadyY: traceY(steady),
};

const WEEK = { width: 760, height: 300, low: 0.42, high: 0.74 };
const days = [...new Set(data.yieldByHour.map(([time]) => String(time).slice(0, 10)))];
const dayWidth = WEEK.width / days.length;
const weekX = (time: string) =>
  days.indexOf(time.slice(0, 10)) * dayWidth + ((Number(time.slice(11, 13)) - 6) / 14) * dayWidth;
const weekY = (value: number) =>
  WEEK.height - ((value - WEEK.low) / (WEEK.high - WEEK.low)) * WEEK.height;
// Browsers do not agree on the short British months: one says "Sep" where another says "Sept".
const dayLabel = (day: string) => {
  const date = new Date(`${day}T12:00:00Z`);
  const month = date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return `${date.getUTCDate()} ${month}`;
};

export const week = {
  ...WEEK,
  days: days.map((day, index) => ({
    day,
    label: dayLabel(day),
    x: (index + 0.5) * dayWidth,
    path: data.yieldByHour
      .filter(([time]) => String(time).startsWith(day))
      .map(
        ([time, value], i) =>
          `${i ? "L" : "M"}${weekX(String(time)).toFixed(1)} ${weekY(Number(value)).toFixed(1)}`,
      )
      .join(""),
  })),
  /** Every hour in the chart, for reading a value off it. */
  hours: data.yieldByHour.map(([time, value]) => ({
    label: `${dayLabel(String(time).slice(0, 10))}, ${String(time).slice(11, 16)}`,
    value: Number(value),
    x: weekX(String(time)),
    y: weekY(Number(value)),
  })),
  ticks: [0.5, 0.6, 0.7].map((value) => ({ value, y: weekY(value) })),
  own: { x: weekX(data.takenAt), y: weekY(reading.psiiYield) },
};
