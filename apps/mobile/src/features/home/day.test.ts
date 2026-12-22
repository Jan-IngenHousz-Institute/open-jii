import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MeasurementItem } from "~/features/recent-measurements/hooks/use-all-measurements";

import { sunAt, sunDay } from "@repo/sun";
import type { Place } from "@repo/sun";

import {
  clock,
  cropOpacity,
  cropPair,
  dayWindow,
  localNoon,
  positionReadings,
  readingTimes,
  summaryAt,
} from "./day";

const WAGENINGEN = { latitude: 51.97, longitude: 5.67 };
const TROMSO = { latitude: 69.65, longitude: 18.96 };
const HOUR = 3_600_000;

const zone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "Europe/Amsterdam";
});
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const at = (hour: number, minute = 0) => new Date(2026, 8, 28, hour, minute).getTime();

function row(time: number, status: MeasurementItem["status"], id = clock(time)): MeasurementItem {
  return {
    key: id,
    id,
    timestamp: new Date(time).toISOString(),
    status,
    experimentName: "Barley",
    protocolName: "",
    questions: [],
    hasComment: false,
    dayKey: "2026-09-28",
    workbookRunId: "",
    failureReason: null,
  };
}

const windowAt = (now: number, readings: MeasurementItem[] = [], place: Place = WAGENINGEN) =>
  dayWindow(sunDay(localNoon(now), place), readingTimes(readings), now);

describe("the day on Home", () => {
  it("shows a real zero until the first reading", () => {
    expect(summaryAt([], null)).toEqual({ count: 0, uploaded: 0, notUploaded: 0, last: undefined });
  });

  it("runs from just before sunrise to just after sunset", () => {
    const { from, to } = windowAt(at(12));
    expect([clock(from), clock(to)]).toEqual(["06:57", "19:57"]);
  });

  it("gets wider for a reading or a moment at night, and gives both a place on the line", () => {
    const night = at(3, 30);
    const now = at(23, 50);
    const { from, to } = windowAt(now, [row(night, "pending")]);
    expect(from).toBeLessThan(night);
    expect(to).toBeGreaterThan(now);
    // The line may end on the next date. The clock still shows local time.
    expect(new Date(to).getDate()).toBe(29);
    expect(clock(to)).toBe("00:10");
    const [point] = positionReadings(readingTimes([row(night, "pending")]), from, to, 320);
    expect(point.x).toBeGreaterThan(0);
    expect(clock(point.time)).toBe("03:30");
  });

  it("shows the whole day in Tromsø in June and in December", () => {
    process.env.TZ = "Europe/Oslo";
    for (const [month, up] of [
      [5, true],
      [11, false],
    ] as const) {
      const now = new Date(2026, month, 21, 12).getTime();
      const early = row(new Date(2026, month, 21, 0, 5).getTime(), "pending");
      const { from, to } = windowAt(now, [early], TROMSO);
      expect(to - from).toBeGreaterThanOrEqual(24 * HOUR);
      expect(from).toBeLessThan(new Date(early.timestamp).getTime());
      for (let time = from; time <= to; time += HOUR)
        expect(sunAt(time, TROMSO).elevation > -0.833).toBe(up);
    }
  });

  it("keeps two readings apart that share a clock time when the clocks go back", () => {
    const first = Date.UTC(2026, 9, 25, 0, 30);
    const rows = [row(first, "pending", "summer"), row(first + HOUR, "pending", "winter")];
    const now = new Date(2026, 9, 25, 12).getTime();
    const { from, to } = windowAt(now, rows);
    const points = positionReadings(readingTimes(rows), from, to, 320);
    expect(points.map((p) => clock(p.time))).toEqual(["02:30", "02:30"]);
    expect(points[1].x).toBeGreaterThan(points[0].x);
    expect(clock(localNoon(now))).toBe("12:00");
  });

  it("includes failed readings in the hollow total and scrubs to the real last answer", () => {
    const rows = readingTimes([
      row(at(7), "successful"),
      row(at(8), "failed"),
      row(at(9), "pending"),
    ]);
    expect(summaryAt(rows, at(6, 59)).count).toBe(0);
    expect(summaryAt(rows, at(8))).toEqual({
      count: 2,
      uploaded: 1,
      notUploaded: 1,
      last: rows[1],
    });
    expect(summaryAt(rows, null)).toEqual({ count: 3, uploaded: 1, notUploaded: 2, last: rows[2] });
    expect(positionReadings(rows, at(7), at(19), 320).map((p) => p.uploaded)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("counts a legacy reading without inventing a time or drawing it at an invalid coordinate", () => {
    const legacy = { ...row(at(7), "failed"), timestamp: "invalid" };
    const rows = readingTimes([legacy, row(at(12), "successful")]);
    expect(windowAt(at(12), [legacy])).toEqual(windowAt(at(12)));
    expect(summaryAt(rows, null).count).toBe(2);
    expect(summaryAt(rows, at(12)).count).toBe(1);
    expect(positionReadings(rows, at(7), at(19), 320)).toEqual([
      expect.objectContaining({ ids: ["12:00"], time: at(12) }),
    ]);
  });

  it.each([5, 12, 23])(
    "keeps all 200 readings distinct at %i:00, even on a narrow phone",
    (hour) => {
      const items = Array.from({ length: 200 }, (_, i) => row(at(hour), "pending", String(i)));
      const { from, to } = windowAt(at(12), items);
      const points = positionReadings(readingTimes(items), from, to, 232);
      expect(new Set(points.map((p) => [p.x, p.level].join())).size).toBe(200);
      expect(points.every((p) => p.x >= 0 && p.x <= 1 && p.level < 8)).toBe(true);
    },
  );

  it("bounds drawing cost and preserves the exact count on exceptionally busy days", () => {
    const rows = readingTimes(
      Array.from({ length: 1500 }, (_, i) =>
        row(at(10), i === 0 ? "failed" : "successful", String(i)),
      ),
    );
    const points = positionReadings(rows, at(7), at(19), 320);
    expect(points.length).toBeLessThanOrEqual(252);
    expect(points.flatMap((p) => p.ids)).toHaveLength(1500);
    expect(points[0].uploaded).toBe(false);
    expect(summaryAt(rows, null).count).toBe(1500);
  });
});

describe("the field pictures", () => {
  const stages = [0.1, 0.5, 0.9];

  it("fades from one picture to the next and holds the first and the last", () => {
    expect(cropPair(stages, 0)).toEqual({ first: 0, mix: 0 });
    expect(cropPair(stages, 0.15)).toEqual({ first: 0, mix: 0 });
    expect(cropPair(stages, 0.3).first).toBe(0);
    expect(cropPair(stages, 0.3).mix).toBeCloseTo(0.5);
    expect(cropPair(stages, 0.5)).toEqual({ first: 1, mix: 0 });
    expect(cropPair(stages, 1)).toEqual({ first: 2, mix: 0 });
  });

  it("always leaves one decoded picture fully in view", () => {
    const pair = { first: 1, mix: 0.5 };
    const seen = (loaded: number[]) => [0, 1, 2].map((n) => cropOpacity(n, pair, loaded));
    expect(seen([1, 2])).toEqual([0, 1, 0.5]);
    expect(seen([1])).toEqual([0, 1, 0]);
    expect(seen([0])).toEqual([1, 0, 0]);
    expect(seen([2])).toEqual([0, 0, 1]);
  });
});
