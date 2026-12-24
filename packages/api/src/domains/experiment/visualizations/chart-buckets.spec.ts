import { describe, expect, it } from "vitest";

import { xScaleOf } from "./chart-buckets.ts";

describe("xScaleOf", () => {
  it("reads the scale from the x column's type", () => {
    expect(xScaleOf("TIMESTAMP", [], "timestamp")).toBe("time");
    expect(xScaleOf("DOUBLE", [], "timestamp")).toBe("number");
    expect(xScaleOf("STRING", [{ timestamp: "12.5" }], "timestamp")).toBeUndefined();
  });

  it("falls back to the first value when the type is unknown", () => {
    expect(xScaleOf(undefined, [{ timestamp: "2026-09-25T12:00:00.000Z" }], "timestamp")).toBe(
      "time",
    );
    expect(xScaleOf(undefined, [{ timestamp: "12.5" }], "timestamp")).toBe("number");
    expect(xScaleOf(undefined, [{ timestamp: "site-a" }], "timestamp")).toBeUndefined();
    expect(xScaleOf(undefined, [], "timestamp")).toBeUndefined();
  });
});
