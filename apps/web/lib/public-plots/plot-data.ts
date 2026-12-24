import type { z } from "zod";

import flashFile from "./barley-flash.json";
import weekFile from "./barley-week.json";
import type { zBarleyFlash, zBarleyWeek, zTomatoLeafTemperature } from "./plot-data.schema";
import tomatoFile from "./tomato-leaf-temperature.json";

// The schemas run in plot-data.test.ts, so a visitor downloads the numbers and not the checks.
export const barleyFlash = flashFile as z.infer<typeof zBarleyFlash>;
export const barleyWeek = weekFile as z.infer<typeof zBarleyWeek>;
export const tomatoLeafTemperature = tomatoFile as z.infer<typeof zTomatoLeafTemperature>;

/** The values editors choose from in Contentful. */
export type PlotId = "barley-flash" | "barley-week" | "tomato-leaf-temperature";

/** The address of each plot on the Plots page. Published links use these, so they never change. */
export const PLOT_FRAGMENT: Record<PlotId, string> = {
  "barley-flash": "one-leaf-flash",
  "barley-week": "barley-midday-light",
  "tomato-leaf-temperature": "tomato-leaf-temperature",
};
export const HOURLY_READINGS_FRAGMENT = "hourly-readings";

const EXPERIMENT_ID: Record<PlotId, string> = {
  "barley-flash": barleyFlash.experiment.id,
  "barley-week": barleyWeek.experiment.id,
  "tomato-leaf-temperature": tomatoLeafTemperature.experiment.id,
};

export function plotExperimentHref(plot: PlotId, locale: string) {
  return `/${locale}/platform/experiments/${EXPERIMENT_ID[plot]}`;
}

export function isPlotId(value: string | null | undefined): value is PlotId {
  return value != null && Object.hasOwn(PLOT_FRAGMENT, value);
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Clock time as a number. Reading it as UTC keeps it the same on every machine. */
const clock = (localTime: string) => Date.parse(`${localTime}Z`);

export const week = (() => {
  const start = clock(`${barleyWeek.from}T00:00`);
  const end = clock(`${barleyWeek.to}T00:00`) + DAY;
  /** Position on the time axis, 0 at the first midnight and 1 at the last. */
  const position = (localTime: string) => (clock(localTime) - start) / (end - start);

  const hours = barleyWeek.hours.map(([time, light, psiiYield, temperature, sensors], index) => ({
    time,
    x: position(time),
    light,
    psiiYield,
    temperature,
    sensors,
    // No flashes were taken at night, so the line breaks there.
    startsLine: index === 0 || clock(time) - clock(barleyWeek.hours[index - 1][0]) > 1.5 * HOUR,
  }));
  const days = Array.from({ length: (end - start) / DAY }, (_, index) => {
    const date = new Date(start + index * DAY).toISOString().slice(0, 10);
    return { date, x: position(`${date}T12:00`) };
  });

  return { hours, days, flashHour: hours.findIndex(({ time }) => time === barleyFlash.takenAt) };
})();

export type WeekHour = (typeof week.hours)[number];

export function nearestHour(x: number) {
  return week.hours.reduce(
    (best, hour, index) => (Math.abs(hour.x - x) < Math.abs(week.hours[best].x - x) ? index : best),
    0,
  );
}

export const flash = (() => {
  const { readings } = barleyFlash;
  // During the flash the sensor reads ten times faster than before and after it.
  const isFast = readings.map(([time], index) => index > 0 && time - readings[index - 1][0] < 0.02);
  const first = isFast.indexOf(true) - 1;
  const last = isFast.lastIndexOf(true);
  const steady = readings.slice(first - 10, first).reduce((sum, [, value]) => sum + value, 0) / 10;
  const peak = readings.reduce(
    (best, [, value], index) => (value > readings[best][1] ? index : best),
    0,
  );
  const highest = readings[peak][1];

  return {
    readings,
    /** The readings on the plot: all but the first, taken as the sensor started up. */
    plotted: readings.slice(barleyFlash.counts.readings - barleyFlash.counts.plotted),
    first,
    last,
    peak,
    steady,
    highest,
    psiiYield: (highest - steady) / highest,
    seconds: readings[last][0] - readings[first][0],
    /** Width of the time axis in seconds. */
    span: Math.ceil(readings[readings.length - 1][0] * 10) / 10 + 0.05,
  };
})();

export const tomatoDays = tomatoLeafTemperature.dates.map((date) => {
  const groups = tomatoLeafTemperature.groups.filter((group) => group.date === date);
  const watered = groups.find(({ group }) => group === "watered");
  const other = groups.find(({ group }) => group !== "watered");
  if (!watered || !other) throw new Error(`Tomato plot: ${date} needs two groups`);
  return { date, watered, other, gap: other.mean - watered.mean };
});
