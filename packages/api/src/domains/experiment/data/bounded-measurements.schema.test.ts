import { expect, it } from "vitest";

import {
  zMeasurementColumnsQueryInput,
  zMeasurementGetInput,
  zMeasurementPostInput,
  zMeasurementQueryInput,
} from "./bounded-measurements.schema.ts";

const id = crypto.randomUUID();
const tableName = "raw_data";
const join = {
  tableName: "weather",
  matchColumn: "station",
  primaryTimeColumn: "timestamp",
  secondaryTimeColumn: "time",
  toleranceMinutes: 5,
};

it("decodes a flat GET and a detailed POST into the same bounded read", () => {
  const body = { tableName, join, page: 1, pageSize: 100 };
  const expected = zMeasurementQueryInput.parse({ id, ...body });
  expect(zMeasurementGetInput.parse({ id, ...body, join: JSON.stringify(join) })).toEqual(expected);
  expect(zMeasurementPostInput.parse({ params: { id }, body })).toEqual(expected);
  expect(
    zMeasurementColumnsQueryInput.parse({ id, tableName, join: JSON.stringify(join) }),
  ).toEqual({ id, tableName, join });
});

it("requires a bounded group count instead of row pagination for both encodings", () => {
  const aggregation = { functions: [{ column: "value", function: "avg" }] };
  const valid = { tableName, aggregation, limit: 100 };
  const get = { id, ...valid, aggregation: JSON.stringify(aggregation) };
  expect(zMeasurementGetInput.parse(get)).toEqual({ id, ...valid });
  expect(zMeasurementPostInput.parse({ params: { id }, body: valid })).toEqual({ id, ...valid });
  for (const extra of [{ limit: 101 }, { page: 1 }, { pageSize: 1 }]) {
    expect(zMeasurementGetInput.safeParse({ ...get, ...extra }).success).toBe(false);
    expect(
      zMeasurementPostInput.safeParse({ params: { id }, body: { ...valid, ...extra } }).success,
    ).toBe(false);
  }
});

it.each([
  { columns: "" },
  { columns: " " },
  { columns: "value,,time" },
  { columns: "value, " },
  { orderBy: "" },
  { orderBy: "  " },
])("rejects empty names in bounded reads with %j", (fields) => {
  const aggregation = { functions: [{ column: "value", function: "avg" }] };
  for (const window of [
    { page: 1, pageSize: 5 },
    { aggregation, limit: 5 },
  ]) {
    const body = { tableName, ...fields, ...window };
    const get = {
      id,
      ...body,
      ...("aggregation" in window && { aggregation: JSON.stringify(aggregation) }),
    };
    expect(zMeasurementGetInput.safeParse(get).success).toBe(false);
    expect(zMeasurementPostInput.safeParse({ params: { id }, body }).success).toBe(false);
    expect(zMeasurementQueryInput.safeParse({ id, ...body }).success).toBe(false);
  }
});

it("accepts comma-separated names without changing spacing or the sort key", () => {
  const body = { tableName, page: 1, pageSize: 10, columns: "time, value", orderBy: "value" };
  expect(zMeasurementGetInput.parse({ id, ...body })).toEqual({ id, ...body });
  expect(zMeasurementPostInput.parse({ params: { id }, body })).toEqual({ id, ...body });
});
