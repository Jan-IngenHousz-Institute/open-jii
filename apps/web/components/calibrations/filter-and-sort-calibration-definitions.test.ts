import { createCalibrationDefinitionSummary } from "@/test/factories";
import { describe, expect, it } from "vitest";

import { filterAndSortCalibrationDefinitions } from "./filter-and-sort-calibration-definitions";

const a = createCalibrationDefinitionSummary({
  name: "Zebra",
  family: "minipar",
  visibility: "public",
  description: null,
  updatedAt: "2024-01-01T00:00:00Z",
});
const b = createCalibrationDefinitionSummary({
  name: "Alpha",
  family: "ambit",
  visibility: "private",
  description: "Lamp BENCH",
  updatedAt: "2025-01-01T00:00:00Z",
});
const c = createCalibrationDefinitionSummary({
  name: "Beta",
  family: "minipar",
  visibility: "private",
  description: "bench",
  updatedAt: "2025-01-01T00:00:00Z",
});
const rows = [a, b, c];
const options = {
  filters: { family: [], visibility: [] },
  search: "",
  sort: [],
  locale: "en-US",
  familyLabel: (value: string) => (value === "minipar" ? "Alpha" : "Zebra"),
  visibilityLabel: (value: string) => (value === "public" ? "Alpha" : "Zebra"),
};

describe("filterAndSortCalibrationDefinitions", () => {
  it("preserves server order and input when no sort is active", () => {
    expect(filterAndSortCalibrationDefinitions(rows, options)).toEqual(rows);
    expect(rows).toEqual([a, b, c]);
  });
  it("combines multiple family values, visibility, and trimmed case-insensitive search", () => {
    const publicBench = createCalibrationDefinitionSummary({
      name: "Public bench",
      family: "minipar",
      visibility: "public",
    });
    expect(
      filterAndSortCalibrationDefinitions([...rows, publicBench], {
        ...options,
        filters: { family: ["minipar", "ambit"], visibility: ["private"] },
        search: "  BENCH  ",
      }),
    ).toEqual([b, c]);
    expect(filterAndSortCalibrationDefinitions(rows, { ...options, search: "zebra" })).toEqual([a]);
    expect(filterAndSortCalibrationDefinitions([a], { ...options, search: "missing" })).toEqual([]);
  });
  it("sorts family and visibility by displayed labels", () => {
    expect(
      filterAndSortCalibrationDefinitions(rows, {
        ...options,
        sort: [{ field: "family", direction: "asc" }],
      }),
    ).toEqual([a, c, b]);
    expect(
      filterAndSortCalibrationDefinitions(rows, {
        ...options,
        sort: [{ field: "visibility", direction: "asc" }],
      }),
    ).toEqual([a, b, c]);
  });
  it("uses secondary sorting and preserves server order for ties", () => {
    expect(
      filterAndSortCalibrationDefinitions(rows, {
        ...options,
        sort: [
          { field: "updated", direction: "desc" },
          { field: "name", direction: "desc" },
        ],
      }),
    ).toEqual([c, b, a]);
    expect(
      filterAndSortCalibrationDefinitions(rows, {
        ...options,
        sort: [{ field: "updated", direction: "desc" }],
      }),
    ).toEqual([b, c, a]);
    expect(rows).toEqual([a, b, c]);
  });
});
