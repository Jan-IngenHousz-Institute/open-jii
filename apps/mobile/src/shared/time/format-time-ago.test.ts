import type { TFunction } from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatTimeAgo } from "~/shared/time/format-time-ago";

const t = ((key: string, vars?: { count: number }) =>
  `${key}:${vars?.count ?? ""}`) as unknown as TFunction;

describe("formatTimeAgo", () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-10-05T12:00:00Z") }));
  afterEach(() => void vi.useRealTimers());

  it.each([
    ["2026-10-05T12:00:30Z", "common:timeAgo.now:"],
    ["2026-10-05T11:59:30Z", "common:timeAgo.now:"],
    ["2026-10-05T11:58:00Z", "common:timeAgo.minutes:2"],
    ["2026-10-05T09:00:00Z", "common:timeAgo.hours:3"],
    ["2026-10-03T11:00:00Z", "common:timeAgo.days:2"],
  ])("%s gives %s", (time, expected) => {
    expect(formatTimeAgo(time, t)).toBe(expected);
  });
});
