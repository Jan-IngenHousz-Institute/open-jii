import { describe, expect, it } from "vitest";

import flashFile from "./barley-flash.json";
import weekFile from "./barley-week.json";
import {
  barleyFlash,
  barleyWeek,
  flash,
  isPlotId,
  nearestHour,
  plotExperimentHref,
  tomatoDays,
  tomatoLeafTemperature,
  week,
} from "./plot-data";
import { zBarleyFlash, zBarleyWeek, zTomatoLeafTemperature } from "./plot-data.schema";
import tomatoFile from "./tomato-leaf-temperature.json";

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: number[]) => sum(values) / values.length;

describe("barley-flash.json", () => {
  it("matches its schema", () => {
    expect(() => zBarleyFlash.parse(flashFile)).not.toThrow();
  });

  it("holds the readings it counts, in the order they were taken", () => {
    const times = barleyFlash.readings.map(([time]) => time);
    expect(times).toHaveLength(barleyFlash.counts.readings);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
  });

  it("explains every reading it leaves out", () => {
    const { readings, plotted } = barleyFlash.counts;
    expect(sum(barleyFlash.exclusions.map(({ count }) => count))).toBe(readings - plotted);
    expect(flash.plotted).toHaveLength(plotted);
  });

  it("gives a yield of 0.53 from a glow that roughly doubles", () => {
    expect(flash.psiiYield).toBeCloseTo(0.53, 2);
    expect(flash.highest / flash.steady).toBeGreaterThan(1.8);
    expect(flash.highest / flash.steady).toBeLessThan(2.3);
    expect(flash.seconds).toBeCloseTo(0.85, 2);
  });
});

describe("barley-week.json", () => {
  const byDay = week.days.map(({ date }) => week.hours.filter(({ time }) => time.startsWith(date)));

  it("matches its schema", () => {
    expect(() => zBarleyWeek.parse(weekFile)).not.toThrow();
  });

  it("covers every day from the first to the last, hour by hour", () => {
    const times = week.hours.map(({ time }) => time);
    expect(times).toEqual([...new Set(times)].sort());
    expect(week.days[0].date).toBe(barleyWeek.from);
    expect(week.days.at(-1)?.date).toBe(barleyWeek.to);
    expect(byDay.every((hours) => hours.length > 0)).toBe(true);
    expect(sum(byDay.map((hours) => hours.length))).toBe(times.length);
  });

  it("breaks the line at night and nowhere else", () => {
    expect(week.hours.filter(({ startsLine }) => startsLine)).toHaveLength(week.days.length);
    expect(byDay.every(([first]) => first.startsLine)).toBe(true);
  });

  it("keeps every hourly mean inside the limits it names", () => {
    const [{ above }, { range }] = barleyWeek.exclusions;
    for (const hour of week.hours) {
      expect(hour.light).toBeLessThanOrEqual(above);
      expect(hour.psiiYield).toBeGreaterThanOrEqual(range[0]);
      expect(hour.psiiYield).toBeLessThanOrEqual(range[1]);
    }
  });

  it("counts fewer plotted than recorded", () => {
    for (const { recorded, plotted } of Object.values(barleyWeek.counts)) {
      expect(plotted).toBeLessThan(recorded);
      expect(plotted).toBeGreaterThan(0);
    }
  });

  // The home page says so of all eight days.
  it("shows a lower yield at noon than in the morning and the evening, every day", () => {
    expect(byDay).toHaveLength(8);
    for (const hours of byDay) {
      const noon = hours.find(({ time }) => time.endsWith("T12:00"));
      expect(noon?.psiiYield).toBeLessThan(hours[0].psiiYield);
      expect(noon?.psiiYield).toBeLessThan(hours[hours.length - 1].psiiYield);
    }
  });

  // The home page says "about every ten minutes".
  it("fits the flash interval it names", () => {
    const flashesPerSensorAndHour =
      barleyWeek.counts.flashes.recorded / sum(week.hours.map(({ sensors }) => sensors));
    const minutes = 60 / flashesPerSensorAndHour;
    expect(Math.abs(minutes - barleyWeek.flashIntervalMinutes)).toBeLessThan(1.5);
  });

  it("holds the hour of the single flash, from the same experiment", () => {
    expect(week.hours[week.flashHour].time).toBe(barleyFlash.takenAt);
    expect(week.hours[week.flashHour].psiiYield).toBeCloseTo(0.5, 2);
    expect(barleyWeek.experiment).toEqual(barleyFlash.experiment);
  });

  it("finds the hour nearest to a place on the time axis", () => {
    expect(nearestHour(0)).toBe(0);
    expect(nearestHour(1)).toBe(week.hours.length - 1);
    expect(nearestHour(week.hours[40].x + 0.0001)).toBe(40);
  });
});

describe("tomato-leaf-temperature.json", () => {
  const { groups, counts, dates } = tomatoLeafTemperature;

  it("matches its schema", () => {
    expect(() => zTomatoLeafTemperature.parse(tomatoFile)).not.toThrow();
  });

  it("holds the readings and plants it counts", () => {
    expect(sum(groups.map(({ readings }) => readings))).toBe(counts.readings);
    expect(sum(groups.map(({ plants }) => plants))).toBe(counts.plantAverages);
    for (const { plants, plantMeans } of groups) expect(plantMeans).toHaveLength(plants);
  });

  it("gives each group the mean of its plants", () => {
    for (const group of groups) expect(mean(group.plantMeans)).toBeCloseTo(group.mean, 1);
  });

  it("compares the watered plants with one other group on each date", () => {
    expect(groups).toHaveLength(dates.length * 2);
    expect(tomatoDays.map(({ other }) => other.group)).toEqual([
      "drought",
      "wateredAgain",
      "drought",
    ]);
  });

  // The home page says so, and the plot has no room above zero.
  it("has every plant below air temperature and on the plot", () => {
    for (const value of groups.flatMap(({ plantMeans }) => plantMeans)) {
      expect(value).toBeLessThan(0);
      expect(value).toBeGreaterThan(-8);
    }
  });

  it("gives the three gaps between the groups", () => {
    expect(tomatoDays.map(({ gap }) => gap.toFixed(1))).toEqual(["1.8", "0.6", "1.2"]);
  });
});

describe("plot ids", () => {
  it("knows the values editors choose from and nothing else", () => {
    expect(isPlotId("barley-week")).toBe(true);
    expect(isPlotId("toString")).toBe(false);
    expect(isPlotId(null)).toBe(false);
  });

  it("links a plot to its own experiment", () => {
    expect(plotExperimentHref("barley-flash", "en-US")).toBe(
      `/en-US/platform/experiments/${barleyFlash.experiment.id}`,
    );
  });
});
