import { describe, expect, it } from "vitest";

import {
  daysUntil,
  formatDateTime,
  formatDateTimeWithYear,
  formatRelativeTime,
  formatShortDate,
  formatTimestamp,
  parseWarehouseTimestamp,
} from "./date";

const NOW = new Date("2026-07-19T12:00:00.000Z").getTime();

describe("formatRelativeTime", () => {
  it("formats minutes, hours, and days in the past", () => {
    expect(formatRelativeTime(new Date(NOW - 5 * 60_000), "en-US", NOW)).toBe("5 minutes ago");
    expect(formatRelativeTime(new Date(NOW - 2 * 3_600_000), "en-US", NOW)).toBe("2 hours ago");
    expect(formatRelativeTime(new Date(NOW - 4 * 86_400_000), "en-US", NOW)).toBe("4 days ago");
  });

  it("falls back to an absolute date beyond 30 days", () => {
    expect(formatRelativeTime(new Date(NOW - 90 * 86_400_000), "en-US", NOW)).toBe("Apr 20, 2026");
  });

  it("respects the locale", () => {
    expect(formatRelativeTime(new Date(NOW - 2 * 3_600_000), "de-DE", NOW)).toBe("vor 2 Stunden");
  });
});

describe("formatShortDate", () => {
  it("formats an ISO string as a short date", () => {
    expect(formatShortDate("2026-07-01T00:00:00.000Z", "en-US")).toMatch(/Ju[nl] \d{1,2}, 2026/);
  });
});

describe("formatDateTime", () => {
  it("carries a day, a month and a time of day", () => {
    expect(formatDateTime("2026-07-01T09:30:00.000Z", "en-US")).toMatch(/Jul \d{1,2}, \d{2}:\d{2}/);
  });

  it("renders month names in the viewer's locale", () => {
    expect(formatDateTime("2026-07-01T09:30:00.000Z", "de-DE")).toContain("Juli");
  });
});

describe("formatDateTimeWithYear", () => {
  it("carries the year as well as the day, the month and the time of day", () => {
    expect(formatDateTimeWithYear("2026-07-01T12:00:00.000Z", "en-US")).toMatch(
      /Jul \d{1,2}, 2026, \d{2}:\d{2}/,
    );
  });

  it("renders month names in the viewer's locale", () => {
    expect(formatDateTimeWithYear("2026-07-01T12:00:00.000Z", "de-DE")).toContain("Juli");
  });
});

describe("formatTimestamp", () => {
  it("resolves to the second, for log and record tables", () => {
    expect(formatTimestamp("2026-07-01T09:30:45.000Z", "en-US")).toMatch(/\d{2}:\d{2}:\d{2}/);
  });
});

describe("daysUntil", () => {
  it("counts whole days remaining, rounding up", () => {
    expect(daysUntil(new Date(NOW + 9 * 86_400_000), NOW)).toBe(9);
    expect(daysUntil(new Date(NOW + 0.5 * 86_400_000), NOW)).toBe(1);
    expect(daysUntil(new Date(NOW - 86_400_000), NOW)).toBe(-1);
  });
});

describe("parseWarehouseTimestamp", () => {
  // Expectations are built with Date.UTC rather than by parsing a string, so a
  // regression to local-time parsing shows up on any machine outside UTC.
  it("reads a zoneless warehouse timestamp as UTC", () => {
    expect(parseWarehouseTimestamp("2026-08-14 11:45:00")?.getTime()).toBe(
      Date.UTC(2026, 7, 14, 11, 45, 0),
    );
  });

  it("keeps an explicit zone as given", () => {
    expect(parseWarehouseTimestamp("2026-08-14T13:45:00+02:00")?.getTime()).toBe(
      Date.UTC(2026, 7, 14, 11, 45, 0),
    );
  });

  it("returns null for unparseable text", () => {
    expect(parseWarehouseTimestamp("not-a-date")).toBeNull();
  });
});
