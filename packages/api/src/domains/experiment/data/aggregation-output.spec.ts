import { describe, expect, it } from "vitest";

import { aggregationOutputName } from "./aggregation-output.ts";

describe("aggregationOutputName", () => {
  it.each([
    [{ column: "time" }, "time"],
    [{ column: "time", timeBucket: "hour" as const }, "time_hour"],
    [
      { column: "light", widthBucket: { origin: 0, width: 5, scale: "number" as const } },
      "light_bucket",
    ],
    [{ column: "v", function: "sum" as const, alias: "my_v" }, "my_v"],
    [{ column: "v", function: "avg" as const }, "v_avg"],
    [{ column: "*", function: "count" as const }, "count_count"],
    [{ column: "a", function: "corr" as const, secondColumn: "b" }, "a_corr_b"],
  ])("names %j as %s", (item, name) => {
    expect(aggregationOutputName(item)).toBe(name);
  });
});
