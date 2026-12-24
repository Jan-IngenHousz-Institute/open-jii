import { describe, expect, it } from "vitest";

import {
  CURVE_STEPS,
  blendViews,
  dayStage,
  firstView,
  heightAt,
  placeFromTimeZone,
  skyAt,
  stageTime,
  sunAt,
  sunDay,
  sunHeight,
  sunView,
  sunWindow,
} from "./index";

const amsterdam = { latitude: 52.4, longitude: 4.9 };
const accra = { latitude: 5.6, longitude: -0.2 };
const uluru = { latitude: -25.3, longitude: 131 };
const tromso = { latitude: 69.6, longitude: 19 };
const wellington = { latitude: -41.3, longitude: 174.8 };
const minutes = (iso: string) => Date.parse(iso) / 60_000;

describe("sunAt", () => {
  // Reference values from the PyEphem astronomy library, without the bending of light by air.
  it.each([
    ["Amsterdam, winter noon", amsterdam, "2026-12-22T11:30Z", 14.14, 177.88],
    ["Amsterdam, summer morning", amsterdam, "2026-06-21T05:00Z", 12.28, 67.39],
    ["Accra", accra, "2026-09-28T09:00Z", 46.49, 99.01],
    ["Uluru, evening", uluru, "2026-12-22T09:30Z", 6.54, 247.13],
    ["Wellington, sun in the north", wellington, "2027-07-01T00:15Z", 25.53, 2.44],
  ])("%s", (_, place, time, elevation, azimuth) => {
    const sun = sunAt(Date.parse(time), place);
    expect(Math.abs(sun.elevation - elevation)).toBeLessThan(0.05);
    expect(Math.abs(sun.azimuth - azimuth)).toBeLessThan(0.05);
  });
});

describe("sunDay", () => {
  it.each([
    [amsterdam, "2026-12-22T11:00Z", "2026-12-22T07:48:45Z", "2026-12-22T15:29:10Z"],
    [amsterdam, "2026-06-21T10:00Z", "2026-06-21T03:17:50Z", "2026-06-21T20:06:35Z"],
    // The day in Australia starts on the previous day in UTC.
    [uluru, "2026-12-22T02:30Z", "2026-12-21T20:22:50Z", "2026-12-22T10:05:55Z"],
  ])("finds sunrise and sunset", (place, midday, sunrise, sunset) => {
    const day = sunDay(Date.parse(midday), place);
    expect(Math.abs((day.sunrise ?? 0) / 60_000 - minutes(sunrise))).toBeLessThan(1);
    expect(Math.abs((day.sunset ?? 0) / 60_000 - minutes(sunset))).toBeLessThan(1);
  });

  it("has neither when the sun stays down or up", () => {
    for (const midday of ["2026-12-22T11:00Z", "2026-06-21T10:00Z"]) {
      const day = sunDay(Date.parse(midday), tromso);
      expect(day.sunrise).toBeUndefined();
      expect(day.sunset).toBeUndefined();
    }
  });
});

describe("sunView", () => {
  const day = sunDay(Date.parse("2026-12-22T11:00Z"), amsterdam);
  const view = sunView(amsterdam, day.sunrise ?? 0, day.sunset ?? 0, day.noon);

  it("starts and ends on the horizon and is highest in the middle", () => {
    expect(view.curve).toHaveLength(CURVE_STEPS + 1);
    expect(view.curve[0]).toBeCloseTo(0, 2);
    expect(view.curve[CURVE_STEPS]).toBeCloseTo(0, 2);
    expect(heightAt(view.curve, view.at)).toBeCloseTo(Math.max(...view.curve), 2);
    expect(view.at).toBeCloseTo(0.5, 1);
  });

  it("keeps the sun on the picture outside the shown hours", () => {
    expect(sunView(amsterdam, 0, 10, -5).at).toBe(0);
    expect(sunView(amsterdam, 0, 10, 15).at).toBe(1);
  });

  it("draws summer higher than winter, and night below the horizon", () => {
    expect(sunHeight(61)).toBeGreaterThan(2 * sunHeight(14));
    expect(sunHeight(90)).toBeLessThan(1);
    expect(sunHeight(-6)).toBeLessThan(0);
  });
});

describe("sunWindow and dayStage", () => {
  const day = sunDay(Date.parse("2026-12-22T11:00Z"), amsterdam);
  const night = sunDay(Date.parse("2026-12-22T11:00Z"), tromso);

  it("runs from before sunrise to after sunset", () => {
    const { from, to } = sunWindow(day);
    expect(from).toBeLessThan(day.sunrise ?? 0);
    expect(to).toBeGreaterThan(day.sunset ?? 0);
    expect(dayStage(day, from)).toBe(0);
    expect(dayStage(day, day.noon)).toBeCloseTo(0.5, 1);
    expect(dayStage(day, to)).toBe(1);
  });

  it("finds the time of a stage", () => {
    expect(stageTime(day, 0)).toBe(day.sunrise);
    expect(stageTime(day, 1)).toBe(day.sunset);
    expect(stageTime(day, dayStage(day, day.noon))).toBeCloseTo(day.noon, 0);
    expect(stageTime(day, -0.1)).toBeLessThan(day.sunrise ?? 0);
    expect(stageTime(night, 0.5)).toBe(night.noon);
  });

  it("covers the whole day without a sunrise", () => {
    const { from, to } = sunWindow(night);
    expect(to - from).toBe(86_400_000);
    expect(dayStage(night, night.noon)).toBe(0.5);
  });
});

describe("skyAt", () => {
  it("goes from night through a warm sky to day", () => {
    expect(skyAt(sunHeight(-12))).toMatchObject({ low: 0, day: 0, light: 0, warmth: 1 });
    expect(skyAt(sunHeight(1))).toMatchObject({ low: 1, day: 0, warmth: 1 });
    expect(skyAt(sunHeight(40))).toMatchObject({ low: 1, day: 1, light: 1, warmth: 0 });
  });
});

describe("blendViews", () => {
  it("moves from the first view to the real one", () => {
    const real = sunView(accra, 0, 86_400_000, 43_200_000);
    expect(firstView.curve).toHaveLength(real.curve.length);
    expect(blendViews(firstView, real, 0)).toEqual(firstView);
    const end = blendViews(firstView, real, 1);
    expect(end.at).toBeCloseTo(real.at);
    expect(end.curve[10]).toBeCloseTo(real.curve[10]);
  });
});

describe("placeFromTimeZone", () => {
  it("knows current and old names", () => {
    expect(placeFromTimeZone("Europe/Amsterdam")).toEqual(amsterdam);
    expect(placeFromTimeZone("Asia/Calcutta")).toEqual(placeFromTimeZone("Asia/Kolkata"));
    expect(placeFromTimeZone("America/New_York").latitude).toBeCloseTo(40.7, 0);
  });

  it("falls back to the offset from UTC", () => {
    expect(placeFromTimeZone("Etc/UTC", 120)).toEqual({ latitude: 0, longitude: 30 });
    expect(placeFromTimeZone(undefined)).toEqual({ latitude: 0, longitude: 0 });
  });
});
