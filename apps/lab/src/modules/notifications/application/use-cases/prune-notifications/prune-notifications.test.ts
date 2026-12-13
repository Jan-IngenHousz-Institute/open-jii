import { expect, it } from "vitest";

import { notificationRetentionDays } from "./prune-notifications.server.ts";

it("defaults notification retention to 90 days and validates configured bounds", () => {
  expect(notificationRetentionDays({})).toBe(90);
  expect(notificationRetentionDays({ NOTIFICATIONS_RETENTION_DAYS: "30" })).toBe(30);
  for (const value of ["0", "-1", "3651", "1.5", "not-a-number"])
    expect(() => notificationRetentionDays({ NOTIFICATIONS_RETENTION_DAYS: value })).toThrow(
      "retention",
    );
});
