import { expect, it } from "vitest";

import { seedFinderInput, seedFinderSearch } from "./finder.ts";

it("preserves exact origin identifiers and accepts combined lot filters", () => {
  expect(seedFinderInput.parse({ trial: "x".repeat(2000), site: "y".repeat(2000) })).toBeDefined();
  expect(
    seedFinderInput.parse({
      q: "Plot 0007",
      trial: " Trial 01 ",
      year: 2026,
      site: "Site A",
      genotype: "df5f6f6e-a052-4ba6-9086-7d49df67c4ca",
      place: "5b7f480f-644c-43b4-b15b-2fd384dcf75b",
    }),
  ).toEqual({
    q: "Plot 0007",
    trial: " Trial 01 ",
    year: 2026,
    site: "Site A",
    genotype: "df5f6f6e-a052-4ba6-9086-7d49df67c4ca",
    place: "5b7f480f-644c-43b4-b15b-2fd384dcf75b",
  });
});

it("rejects forged scope, invalid identifiers and unbounded RPC filters", () => {
  for (const input of [
    { organizationId: "other" },
    { collectionId: "other" },
    { genotype: "not-a-uuid" },
    { place: "not-a-uuid" },
    { q: "x".repeat(201) },
    { trial: "x".repeat(2001) },
    { site: "x".repeat(2001) },
    { year: "2026" },
    { year: 2026.5 },
  ])
    expect(seedFinderInput.safeParse(input).success).toBe(false);
});

it("clears invalid URL fields independently without discarding valid filters", () => {
  expect(
    seedFinderSearch.parse({
      q: "0007",
      place: "bad",
      year: "2026",
      trial: "Trial A",
      unrelated: "not a server filter",
    }),
  ).toEqual({ q: "0007", year: 2026, trial: "Trial A" });
  expect(seedFinderSearch.parse({ year: "bad", q: "x".repeat(201) })).toEqual({});
});

it("validates explicit numeric compatibility/range and preserves stock URL semantics", () => {
  const observation = {
    typeId: "df5f6f6e-a052-4ba6-9086-7d49df67c4ca",
    compatibilityKey: '["number","g"]',
    min: "1.0000000001",
    max: "2",
  };
  expect(
    seedFinderInput.parse({
      stock: "low",
      lifecycle: "quarantined",
      observation,
    }),
  ).toEqual({ stock: "low", lifecycle: "quarantined", observation });
  for (const value of [
    { ...observation, min: "3" },
    { ...observation, min: "1e3" },
    { ...observation, max: "1e3" },
    { ...observation, compatibilityKey: '["text",null]' },
    { ...observation, compatibilityKey: '[ "number", "g" ]' },
  ])
    expect(seedFinderInput.safeParse({ observation: value }).success).toBe(false);
  expect(seedFinderSearch.parse({ stock: "invalid", q: "0007" })).toEqual({
    stock: "all",
    q: "0007",
  });
  expect(seedFinderSearch.parse({ stock: "used_up", observation })).toEqual({
    stock: "used_up",
    observation,
  });
  expect(
    seedFinderSearch.parse({
      q: "0007",
      observation: { ...observation, max: "1e3" },
    }),
  ).toEqual({ q: "0007" });
});
