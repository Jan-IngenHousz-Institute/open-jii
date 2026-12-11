import { describe, expect, it } from "vitest";

import { isNight, isQuiet, quietHoursSchema } from "./status-quiet-hours.ts";
import type { QuietHours } from "./status-quiet-hours.ts";

const HOURS: QuietHours = { fromHour: 19, untilHour: 9, timezone: "Europe/Amsterdam" };

describe("isQuiet", () => {
  it.each([
    // Wednesday 9 December 2026: Amsterdam is an hour ahead of UTC.
    { at: "2026-12-09T07:59:00Z", quiet: true },
    { at: "2026-12-09T08:00:00Z", quiet: false },
    { at: "2026-12-09T17:59:00Z", quiet: false },
    { at: "2026-12-09T18:00:00Z", quiet: true },
    { at: "2026-12-09T23:30:00Z", quiet: true },
    // Wednesday 8 July 2026: two hours ahead, so the same local hours fall an hour earlier in UTC.
    { at: "2026-07-08T06:59:00Z", quiet: true },
    { at: "2026-07-08T07:00:00Z", quiet: false },
    { at: "2026-07-08T16:59:00Z", quiet: false },
    { at: "2026-07-08T17:00:00Z", quiet: true },
    // Saturday and Sunday at midday.
    { at: "2026-12-12T11:00:00Z", quiet: true },
    { at: "2026-12-13T11:00:00Z", quiet: true },
    // Friday 22:30 UTC is still Friday night in Amsterdam; Sunday 23:30 UTC is already Monday there.
    { at: "2026-12-11T22:30:00Z", quiet: true },
    { at: "2026-12-13T23:30:00Z", quiet: true },
  ])("should say $quiet at $at", ({ at, quiet }) => {
    expect(isQuiet(HOURS, new Date(at))).toBe(quiet);
  });
});

describe("isNight", () => {
  const NIGHT: QuietHours = { fromHour: 21, untilHour: 8, timezone: "Europe/Amsterdam" };

  it.each([
    // Saturday 12 December 2026: weekends are days like any other.
    { at: "2026-12-12T06:59:00Z", night: true },
    { at: "2026-12-12T07:00:00Z", night: false },
    { at: "2026-12-12T11:00:00Z", night: false },
    { at: "2026-12-12T19:59:00Z", night: false },
    { at: "2026-12-12T20:00:00Z", night: true },
  ])("should say $night at $at", ({ at, night }) => {
    expect(isNight(NIGHT, new Date(at))).toBe(night);
  });
});

describe("quietHoursSchema", () => {
  it("should read the hours the publisher is configured with", () => {
    const configured = JSON.stringify({ fromHour: 19, untilHour: 9, timezone: "Europe/Amsterdam" });

    expect(quietHoursSchema.parse(JSON.parse(configured))).toEqual(HOURS);
  });

  it("should refuse hours without a time zone", () => {
    expect(() => quietHoursSchema.parse({ fromHour: 19, untilHour: 9 })).toThrow();
  });
});
