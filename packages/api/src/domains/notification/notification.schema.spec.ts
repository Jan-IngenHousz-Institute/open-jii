import { describe, expect, it } from "vitest";

import { NOTIFICATION_TYPES } from "./notification.schema.ts";

describe("app connection permissions", () => {
  const params = NOTIFICATION_TYPES.app_connected.params;
  const connectedAt = "2026-12-02T09:30:00.000Z";

  it("accepts granted or omitted permissions", () => {
    expect(params.parse({ connectedAt, readAccess: "true" })).toEqual({
      connectedAt,
      readAccess: "true",
    });
  });

  it.each(["readAccess", "writeAccess"])("rejects other markers for %s", (permission) => {
    expect(params.safeParse({ connectedAt, [permission]: "false" }).success).toBe(false);
  });
});
