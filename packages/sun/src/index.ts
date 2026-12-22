import { places } from "./places.ts";

/** A position on Earth in degrees, north and east positive. */
export interface Place {
  latitude: number;
  longitude: number;
}

/** The sun over one day at one place. Times are epoch milliseconds. */
export interface SunDay {
  place: Place;
  /** When the sun is highest. */
  noon: number;
  /** Both are missing when the sun stays up or down all day. */
  sunrise?: number;
  sunset?: number;
}

/** What a picture of the day needs: the curve from left to right and where the sun is on it. */
export interface SunView {
  /** Heights at even steps from the left edge to the right edge, see `sunHeight`. */
  curve: number[];
  /** The sun's place on the curve, from 0 (left edge) to 1 (right edge). */
  at: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RAD = Math.PI / 180;
/** The upper edge of the sun touches the horizon here, because air bends its light. */
const RISE = -0.833;
/** Enough steps for a smooth curve across a wide screen. */
export const CURVE_STEPS = 48;

function wrap(degrees: number) {
  return ((((degrees + 180) % 360) + 360) % 360) - 180;
}

/** Degrees the Earth has turned past the moment the sun was due north or south, and its tilt. */
function hourAngle(time: number, longitude: number) {
  // Low precision solar coordinates from the Astronomical Almanac, good to about 0.01 degrees.
  const n = time / DAY - 10957.5; // days since 1 January 2000, 12:00 UTC
  const mean = 280.46 + 0.9856474 * n;
  const anomaly = (357.528 + 0.9856003 * n) * RAD;
  const ecliptic = (mean + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = (23.439 - 0.0000004 * n) * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic)) / RAD;
  const sidereal = 280.46062 + 360.98564737 * n + longitude;
  return {
    angle: wrap(sidereal - ascension),
    declination: Math.asin(Math.sin(tilt) * Math.sin(ecliptic)),
  };
}

/**
 * Where the sun stands, in degrees. Elevation 0 is the horizon and 90 is straight up.
 * Azimuth 90 is east, 180 is south and 270 is west. Bending of light by air is left out.
 */
export function sunAt(time: number, place: Place) {
  const { angle, declination } = hourAngle(time, place.longitude);
  const h = angle * RAD;
  const latitude = place.latitude * RAD;
  const up =
    Math.sin(latitude) * Math.sin(declination) +
    Math.cos(latitude) * Math.cos(declination) * Math.cos(h);
  const south = Math.cos(h) * Math.sin(latitude) - Math.tan(declination) * Math.cos(latitude);
  return {
    elevation: Math.asin(Math.max(-1, Math.min(1, up))) / RAD,
    azimuth: (Math.atan2(Math.sin(h), south) / RAD + 540) % 360,
  };
}

/** The moment between two times when the sun crosses the horizon. */
function crossing(from: number, to: number, place: Place) {
  const rising = sunAt(from, place).elevation < RISE;
  let a = from;
  let b = to;
  while (b - a > 1000) {
    const middle = (a + b) / 2;
    if (sunAt(middle, place).elevation < RISE === rising) a = middle;
    else b = middle;
  }
  return Math.round((a + b) / 2);
}

/** The sun's day around a local midday. Pass 12:00 on the calendar day you mean. */
export function sunDay(midday: number, place: Place): SunDay {
  let noon = midday;
  for (let i = 0; i < 3; i++) noon -= (hourAngle(noon, place.longitude).angle / 360) * DAY;
  noon = Math.round(noon);
  const up = (time: number) => sunAt(time, place).elevation >= RISE;
  const before = noon - DAY / 2;
  const after = noon + DAY / 2;
  if (!up(noon)) return { place, noon };
  return {
    place,
    noon,
    ...(!up(before) && { sunrise: crossing(before, noon, place) }),
    ...(!up(after) && { sunset: crossing(noon, after, place) }),
  };
}

/**
 * The height to draw the sun at: 0 on the horizon, close to 1 straight above, below 0 at night.
 * Low suns are drawn higher than they are, so a winter day at 52 degrees north still has an arc.
 */
export function sunHeight(elevation: number) {
  return Math.tanh((elevation - RISE) / 32);
}

/** The hours to show: a little before sunrise until a little after sunset, or the whole day. */
export function sunWindow({ noon, sunrise, sunset }: SunDay) {
  if (sunrise === undefined || sunset === undefined)
    return { from: noon - DAY / 2, to: noon + DAY / 2 };
  return { from: sunrise - 0.6 * HOUR, to: sunset + 0.6 * HOUR };
}

/** The hours that a stage of the day counts from and to. */
function stageHours({ noon, sunrise, sunset }: SunDay) {
  "worklet";
  return { start: sunrise ?? noon - DAY / 2, end: sunset ?? noon + DAY / 2 };
}

/** How far the day has come: 0 at sunrise, about 0.5 at noon, 1 at sunset. */
export function dayStage(day: SunDay, time: number) {
  "worklet";
  const { start, end } = stageHours(day);
  return Math.max(0, Math.min(1, (time - start) / (end - start)));
}

/** The time of a stage, the way back from `dayStage`. Below 0 is before sunrise, above 1 after sunset. */
export function stageTime(day: SunDay, stage: number) {
  const { start, end } = stageHours(day);
  return start + stage * (end - start);
}

function ramp(from: number, to: number, value: number) {
  "worklet";
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * How strongly to show each layer of a drawn sky, for a sun at this height on the curve. The night
 * sky lies at the bottom, then `low` (sunrise and sunset), then `day`. `light` is for the field.
 */
export function skyAt(height: number) {
  "worklet";
  const elevation = 32 * Math.atanh(Math.max(-0.99, Math.min(0.99, height))) - 0.833;
  return {
    low: ramp(-9, 0, elevation),
    day: ramp(3, 17, elevation),
    light: ramp(-7, 9, elevation),
    /** 1 for a sun near the horizon, 0 for one high up. */
    warmth: 1 - ramp(4, 22, elevation),
  };
}

/** The curve between two times, with the sun at `now`. */
export function sunView(place: Place, from: number, to: number, now: number): SunView {
  const curve: number[] = [];
  for (let i = 0; i <= CURVE_STEPS; i++)
    curve.push(sunHeight(sunAt(from + ((to - from) * i) / CURVE_STEPS, place).elevation));
  return { curve, at: Math.max(0, Math.min(1, (now - from) / (to - from))) };
}

/** Height of the curve at `at`, from 0 to 1. */
export function heightAt(curve: readonly number[], at: number) {
  "worklet";
  const step = Math.max(0, Math.min(1, at)) * (curve.length - 1);
  const i = Math.min(Math.floor(step), curve.length - 2);
  return curve[i] + (curve[i + 1] - curve[i]) * (step - i);
}

/** A picture between two others, for the move from the first view to the real one. */
export function blendViews(from: SunView, to: SunView, progress: number): SunView {
  "worklet";
  const t = progress * progress * (3 - 2 * progress);
  return {
    curve: from.curve.map((height, i) => height + (to.curve[i] - height) * t),
    at: from.at + (to.at - from.at) * t,
  };
}

/**
 * The first picture, before a place is known: a day of twelve hours with the sun coming up.
 * It has as many steps as `sunView`, so the two can be blended.
 */
export const firstView: SunView = {
  curve: Array.from({ length: CURVE_STEPS + 1 }, (_, i) =>
    sunHeight(50 * Math.sin(((i / CURVE_STEPS - 0.06) / 0.88) * Math.PI)),
  ),
  at: 0.06,
};

let known: Map<string, Place> | undefined;

/**
 * The main city of a time zone, such as "Europe/Amsterdam". It stands in for the real position
 * when that is not known, and needs no permission. For a name without a city it uses the equator
 * and the offset from UTC in minutes, as `-new Date().getTimezoneOffset()` gives it.
 */
export function placeFromTimeZone(name: string | undefined, offsetMinutes = 0): Place {
  known ??= new Map(
    places.split(";").map((row) => {
      const [zone, latitude, longitude] = row.split(" ");
      return [zone, { latitude: Number(latitude), longitude: Number(longitude) }];
    }),
  );
  return known.get(name ?? "") ?? { latitude: 0, longitude: offsetMinutes / 4 };
}
