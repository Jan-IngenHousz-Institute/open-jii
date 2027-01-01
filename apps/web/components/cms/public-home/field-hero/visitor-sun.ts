import sunData from "~/public/barley-day/sun.json";

import {
  CURVE_STEPS,
  dayStage,
  placeFromTimeZone,
  stageTime,
  sunAt,
  sunDay,
  sunHeight,
  sunView,
  sunWindow,
} from "@repo/sun";
import type { Place, SunDay, SunView } from "@repo/sun";

import { END, NOON, NOON_INDEX, PER_HOUR } from "./daylight-images";

/** The visitor's day, with the times at the left and right edge of the opening. */
export interface VisitorDay {
  day: SunDay;
  from: number;
  to: number;
}

/** One moment of the opening. */
export interface Scene {
  view: SunView;
  /** Hours after 07:00 on the recorded day. The measured numbers belong to it. */
  hour: number;
  /** The picture of the crop, in half hours after 07:00. */
  frame: number;
  /** The visitor's clock. */
  time: number;
  /** 0 while the plot is spread as in the first picture, 1 when it stands under the curve. */
  spread: number;
}

/** Where the horizon and the highest sun lie in the picture, as parts of its height. */
export const skyFrame = {
  wide: { horizon: sunData.horizon, rise: 0.33 },
  phone: { horizon: sunData.mobileHorizon, rise: 0.165 },
};

const HOUR = 3_600_000;
// The sun positions in sun.json are those of Wageningen on 28 September 2026.
const recorded = sunDay(Date.UTC(2026, 8, 28, 10), { latitude: 51.97, longitude: 5.67 });
const SEVEN = Date.UTC(2026, 8, 28, 5);
const SUNRISE = (stageTime(recorded, 0) - SEVEN) / HOUR;
const SUNSET = (stageTime(recorded, 1) - SEVEN) / HOUR;

const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));

/** 12:00 on the visitor's calendar day. */
export function midday(now: number) {
  return new Date(now).setHours(12, 0, 0, 0);
}

export function visitorDay(localMidday: number, place: Place): VisitorDay {
  const day = sunDay(localMidday, place);
  return { day, ...sunWindow(day) };
}

export function zonePlace(now: number) {
  return placeFromTimeZone(
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    -new Date(now).getTimezoneOffset(),
  );
}

/** The exact position, only when the visitor has already allowed it for this site. It never asks. */
export async function allowedPlace(): Promise<Place | undefined> {
  try {
    const permission = await navigator.permissions.query({ name: "geolocation" });
    if (permission.state !== "granted") return undefined;
    const { coords } = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { maximumAge: HOUR });
    });
    return { latitude: coords.latitude, longitude: coords.longitude };
  } catch {
    return undefined;
  }
}

/** The recorded hour at the same stage of the day. The measurements end at 19:00. */
export function recordedHour({ day }: VisitorDay, time: number) {
  return between(0, SUNRISE + dayStage(day, time) * (SUNSET - SUNRISE), END);
}

/** The visitor's time at a recorded hour, the way back from `recordedHour`. */
export function visitorTime({ day }: VisitorDay, hour: number) {
  return stageTime(day, (hour - SUNRISE) / (SUNSET - SUNRISE));
}

/** Where a recorded hour stands between the left and right edge. */
export function placeOnCurve(today: VisitorDay, hour: number) {
  return (visitorTime(today, hour) - today.from) / (today.to - today.from);
}

export function isDarkAllDay({ day }: VisitorDay) {
  if (day.sunrise !== undefined || day.sunset !== undefined) return false;
  return sunHeight(sunAt(day.noon, day.place).elevation) < 0;
}

export function sceneAt(today: VisitorDay, time: number): Scene {
  const hour = recordedHour(today, time);
  return {
    view: sunView(today.day.place, today.from, today.to, time),
    hour,
    // A day without sun gets the picture from before sunrise, which has no hard shadows.
    frame: (isDarkAllDay(today) ? SUNRISE : hour) * PER_HOUR,
    time,
    spread: 1,
  };
}

/**
 * What the first picture shows: the recorded noon with its own curve. The move to the visitor's sun
 * starts here, so the first drawn frame joins up with the picture. `scale` is the width of the
 * picture in screens.
 */
export function posterScene(phone: boolean, scale: number): Scene {
  const { horizon, rise } = skyFrame[phone ? "phone" : "wide"];
  const onScreen = (x: number) => 0.5 + (x - 0.5) * scale;
  const points = sunData.steps.map((step) => ({
    x: onScreen(phone ? step.mobileX : step.x),
    height: (horizon - (phone ? step.mobileY : step.y)) / rise,
  }));
  const curve = Array.from({ length: CURVE_STEPS + 1 }, (_, i) => {
    const x = i / CURVE_STEPS;
    const found = points.findIndex((point) => point.x >= x);
    const after = found < 0 ? points.length - 1 : Math.max(1, found);
    const [a, b] = [points[after - 1], points[after]];
    return a.height + ((b.height - a.height) * (x - a.x)) / (b.x - a.x);
  });
  return {
    view: { curve, at: points[NOON * 6].x },
    hour: NOON,
    frame: NOON_INDEX,
    time: 0,
    spread: 0,
  };
}
