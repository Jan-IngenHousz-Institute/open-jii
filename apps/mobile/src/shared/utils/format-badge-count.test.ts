import { describe, expect, it } from "vitest";

import { formatBadgeCount } from "./format-badge-count";

describe("formatBadgeCount", () => {
  it.each([
    [0, undefined],
    [1, "1"],
    [99, "99"],
    [100, "99+"],
  ])("shows %i as %s", (count, expected) => {
    expect(formatBadgeCount(count)).toBe(expected);
  });
});
