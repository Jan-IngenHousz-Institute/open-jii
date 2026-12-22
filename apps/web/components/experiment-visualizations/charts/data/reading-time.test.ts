import { describe, expect, it } from "vitest";

import { isEpochTime, normalizeTimestamp, readingTimeScale } from "./reading-time";

describe("reading times", () => {
  const first = Date.UTC(2000, 0, 1);
  const last = Date.UTC(10000, 0, 1) - 1;
  it("includes the first and last milliseconds of years 2000 through 9999", () => {
    expect([first - 1, first, last, last + 1].map(isEpochTime)).toEqual([false, true, true, false]);
  });
  it("classifies valid times together and skips gaps", () => {
    expect(readingTimeScale([null, first, NaN, last])).toBe("date");
    expect(readingTimeScale([null, Infinity])).toBe("linear");
    expect(readingTimeScale([250, 1000])).toBe("linear");
    expect(readingTimeScale([250, first])).toBe("mixed");
    expect(readingTimeScale(["1999-12-31T23:59:59Z", 250])).toBe("mixed");
  });
  it.each(["2025-13-01", "2025-11-27T09:60:00Z"])(
    "rejects an invalid date or clock in %s",
    (time) => {
      expect(normalizeTimestamp(time)).toBeNull();
    },
  );

  it("assumes UTC, applies offsets and preserves fractional seconds", () => {
    expect(normalizeTimestamp("2025-11-27 09:00:00.123456")).toBe("2025-11-27T09:00:00.123456Z");
    expect(normalizeTimestamp("2025-11-27T00:00:00+09:30")).toBe("2025-11-26T14:30:00.000Z");
    expect(normalizeTimestamp("2025-02-29")).toBeNull();
  });

  it.each([
    ["2025-11-27 9:00:00", "2025-11-27T09:00:00.000Z"],
    ["2025-11-27 09:00:00", "2025-11-27T09:00:00.000Z"],
    ["2025-11-27T9:02", "2025-11-27T09:02:00.000Z"],
    ["2025-11-27 9:00:00.123456", "2025-11-27T09:00:00.123456Z"],
    ["2025-11-27 9:00:00Z", "2025-11-27T09:00:00.000Z"],
    ["2025-11-27 9:00:00+09:30", "2025-11-26T23:30:00.000Z"],
    ["2025-11-27 9:60:00", null],
    ["2025-02-29 9:00:00", null],
  ])("reads %s with its hour padded", (time, utc) => {
    expect(normalizeTimestamp(time)).toBe(utc);
  });
});
