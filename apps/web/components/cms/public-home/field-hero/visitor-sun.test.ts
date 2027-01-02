import { afterEach, describe, expect, it, vi } from "vitest";
import sunData from "~/public/barley-day/sun.json";

import { heightAt } from "@repo/sun";

import { END, NOON } from "./daylight-images";
import {
  allowedPlace,
  isDarkAllDay,
  midday,
  placeOnCurve,
  posterScene,
  recordedHour,
  sceneAt,
  skyFrame,
  visitorDay,
  visitorTime,
  zonePlace,
} from "./visitor-sun";

const HOUR = 3_600_000;
const wageningen = { latitude: 51.97, longitude: 5.67 };
const tromso = { latitude: 69.65, longitude: 18.96 };

const june = Date.parse("2026-06-21T10:00Z");
const december = Date.parse("2026-12-22T11:00Z");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the visitor's day and the recorded day", () => {
  it.each([
    ["Wageningen", wageningen, "2026-12-22T11:00Z"],
    ["Wageningen in June", wageningen, "2026-06-21T10:00Z"],
    ["Accra", { latitude: 5.6, longitude: -0.19 }, "2026-12-22T12:00Z"],
    ["Quito", { latitude: -0.18, longitude: -78.47 }, "2026-12-22T17:00Z"],
    ["Uluru", { latitude: -25.34, longitude: 131.04 }, "2026-12-22T02:30Z"],
  ])("meet at sunrise and sunset in %s, and map both ways", (_, place, noon) => {
    const today = visitorDay(Date.parse(noon), place);
    const { sunrise = 0, sunset = 0 } = today.day;
    // The sun rose at 07:33 on the recorded day. The measurements end just before it set.
    expect(recordedHour(today, sunrise)).toBeCloseTo(0.55, 2);
    expect(recordedHour(today, sunset)).toBe(END);
    expect(recordedHour(today, today.from)).toBe(recordedHour(today, sunrise));
    for (const hour of [1, 3.5, 5, 8, 11.5])
      expect(recordedHour(today, visitorTime(today, hour))).toBeCloseTo(hour, 6);
    for (const part of [0.2, 0.5, 0.9]) {
      const moment = sunrise + part * (sunset - sunrise);
      expect(visitorTime(today, recordedHour(today, moment))).toBeCloseTo(moment, -1);
    }
    // Time runs from left to right, south of the equator as well, and the plot stays on the screen.
    expect(placeOnCurve(today, 0)).toBeGreaterThan(-0.02);
    expect(placeOnCurve(today, 5)).toBeGreaterThan(placeOnCurve(today, 4));
    expect(placeOnCurve(today, END)).toBeLessThan(1);
    expect(sceneAt(today, today.day.noon).view.at).toBeCloseTo(0.5, 1);
  });

  it("count from 12:00 on the visitor's calendar day", () => {
    const noon = new Date(2026, 11, 22, 12).getTime();
    expect(midday(new Date(2026, 11, 22, 0, 5).getTime())).toBe(noon);
    expect(midday(new Date(2026, 11, 22, 23, 55).getTime())).toBe(noon);
  });

  it("keeps the sun below the horizon at night, at the side where it set or will rise", () => {
    const today = visitorDay(december, wageningen);
    const evening = sceneAt(today, Date.parse("2026-12-22T18:00Z"));
    const morning = sceneAt(today, Date.parse("2026-12-22T04:00Z"));
    expect(evening.view.at).toBe(1);
    expect(morning.view.at).toBe(0);
    for (const { view } of [evening, morning])
      expect(heightAt(view.curve, view.at)).toBeLessThan(0);
  });

  it("spans the whole day in Tromsø in June, with the sun always up", () => {
    const today = visitorDay(june, tromso);
    expect(today.to - today.from).toBe(24 * HOUR);
    expect(isDarkAllDay(today)).toBe(false);
    const { view, hour, frame } = sceneAt(today, today.day.noon);
    expect(Math.min(...view.curve)).toBeGreaterThan(0);
    expect(frame).toBe(hour * 2);
  });

  it("shows a crop without hard shadows in Tromsø in December, with the sun always down", () => {
    const today = visitorDay(december, tromso);
    expect(isDarkAllDay(today)).toBe(true);
    const { view, hour, frame } = sceneAt(today, today.day.noon);
    expect(Math.max(...view.curve)).toBeLessThan(0);
    expect(hour).toBeCloseTo(6.45, 1);
    expect(Math.round(frame)).toBe(1);
  });
});

describe("the first picture", () => {
  it.each([false, true])("has its sun where the picture has it (phone: %s)", (phone) => {
    const noon = sunData.steps[NOON * 6];
    const { horizon, rise } = skyFrame[phone ? "phone" : "wide"];
    const { view } = posterScene(phone, 1);
    expect(view.at).toBeCloseTo(phone ? noon.mobileX : noon.x);
    const y = horizon - heightAt(view.curve, view.at) * rise;
    expect(y).toBeCloseTo(phone ? noon.mobileY : noon.y, 2);
  });

  it("follows a picture that is wider than the screen", () => {
    expect(posterScene(false, 1.4).view.at).toBeCloseTo(0.5 + (0.34994 - 0.5) * 1.4);
  });
});

describe("the place", () => {
  function stubLocation(query: () => Promise<{ state: string }>) {
    const ask = vi.fn((found: (position: unknown) => void) =>
      found({ coords: { latitude: 51.97, longitude: 5.67 } }),
    );
    vi.stubGlobal("navigator", {
      permissions: { query },
      geolocation: { getCurrentPosition: ask },
    });
    return ask;
  }

  it("comes from the time zone", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      timeZone: "Africa/Accra",
    } as Intl.ResolvedDateTimeFormatOptions);
    expect(zonePlace(Date.now())).toEqual({ latitude: 5.6, longitude: -0.2 });
  });

  it("is exact when the visitor has already allowed it", async () => {
    stubLocation(() => Promise.resolve({ state: "granted" }));
    expect(await allowedPlace()).toEqual(wageningen);
  });

  it.each(["prompt", "denied"])("never asks when the permission is %s", async (state) => {
    const ask = stubLocation(() => Promise.resolve({ state }));
    expect(await allowedPlace()).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
  });

  it("copes with a browser or a policy that refuses the question", async () => {
    const ask = stubLocation(() => Promise.reject(new TypeError("Not allowed")));
    expect(await allowedPlace()).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", {});
    expect(await allowedPlace()).toBeUndefined();
  });
});
