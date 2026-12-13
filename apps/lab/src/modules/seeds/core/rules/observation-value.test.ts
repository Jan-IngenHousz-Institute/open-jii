import { expect, it } from "vitest";

import { observationDefinition, observationNumericFilter } from "../models/observation.ts";
import { observationCompatibilityKey } from "./observation-compatibility.ts";
import { validateObservationValue } from "./observation-value.ts";

const definition = observationDefinition.parse({
  name: "Mass",
  valueKind: "number",
  unit: "g",
  min: "0",
  max: "10",
});
it("validates exact decimal values without floating point or silent rounding", () => {
  expect(validateObservationValue(definition, "0.1234567891").numericValue).toBe("0.1234567891");
  for (const value of ["-0.1", "10.01", "1e2", "0.12345678912", 2, null])
    expect(() => validateObservationValue(definition, value)).toThrow();
});
it("requires ordered numeric ranges and keeps units explicit", () => {
  expect(
    observationDefinition.safeParse({
      name: "Height",
      valueKind: "number",
      min: "2",
      max: "1",
    }).success,
  ).toBe(false);
  expect(
    observationDefinition.safeParse({
      name: "Colour",
      valueKind: "text",
      min: "0",
    }).success,
  ).toBe(false);
  expect(observationCompatibilityKey({ valueKind: "number", unit: null })).not.toBe(
    observationCompatibilityKey({ valueKind: "number", unit: "" }),
  );
  expect(observationCompatibilityKey({ valueKind: "number", unit: "mg" })).not.toBe(
    observationCompatibilityKey({ valueKind: "number", unit: "g" }),
  );
});
it("keeps germination counts and derives a bounded decimal percentage", () => {
  const germination = observationDefinition.parse({
    name: "Germination",
    valueKind: "germination",
    unit: "%",
    min: "0",
    max: "100",
  });
  expect(validateObservationValue(germination, { tested: 10, germinated: 8 })).toEqual({
    value: { tested: 10, germinated: 8 },
    numericValue: "80",
  });
  expect(validateObservationValue(germination, { tested: 3, germinated: 1 }).numericValue).toBe(
    "33.3333333333",
  );
  for (const value of [
    { tested: 0, germinated: 0 },
    { tested: 2, germinated: 3 },
    { tested: 2.5, germinated: 1 },
    { tested: 2, germinated: -1 },
  ])
    expect(() => validateObservationValue(germination, value)).toThrow();
});
it("preserves false and validates actual calendar dates", () => {
  expect(
    validateObservationValue(
      { ...definition, valueKind: "boolean", unit: null, min: null, max: null },
      false,
    ).value,
  ).toBe(false);
  expect(() =>
    validateObservationValue(
      { ...definition, valueKind: "date", unit: null, min: null, max: null },
      "2026-02-30",
    ),
  ).toThrow();
  expect(
    validateObservationValue(
      { ...definition, valueKind: "date", unit: null, min: null, max: null },
      "2024-02-29",
    ).value,
  ).toBe("2024-02-29");
});

it("returns validation failures for malformed filter bounds without throwing", () => {
  const filter = {
    typeId: "00000000-0000-4000-8000-000000000001",
    compatibilityKey: '["number","g"]',
  };
  for (const invalid of ["1e3", "", "-", "+1", "01", " 1", "0.12345678912", "9".repeat(21)]) {
    for (const bounds of [
      { min: invalid, max: "2" },
      { min: "1", max: invalid },
      { min: invalid, max: invalid },
      { min: invalid },
      { max: invalid },
    ]) {
      expect(observationNumericFilter.safeParse({ ...filter, ...bounds }).success).toBe(false);
    }
  }
  expect(observationNumericFilter.safeParse({ ...filter, min: "2", max: "1" }).success).toBe(false);
  expect(
    observationNumericFilter.safeParse({
      ...filter,
      min: "0.1234567891",
      max: "0.1234567892",
    }).success,
  ).toBe(true);
});
it("returns validation failures for malformed definition bounds without throwing", () => {
  for (const invalid of ["1e3", "", "-", "+1", "01", " 1", "0.12345678912", "9".repeat(21)]) {
    for (const bounds of [
      { min: invalid, max: "2" },
      { min: "1", max: invalid },
      { min: invalid, max: invalid },
      { min: invalid },
      { max: invalid },
    ]) {
      expect(observationDefinition.safeParse({ ...definition, ...bounds }).success).toBe(false);
    }
  }
});
