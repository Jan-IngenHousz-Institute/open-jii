import { expect, it } from "vitest";

import { seedImportColumns, seedImportTemplate } from "../../core/models/import.ts";
import { parseSeedImport } from "./import-parser.server.ts";

function csv(change: Partial<Record<string, string>> = {}) {
  const row = {
    lot_code: "001a",
    packet_code: "p-001",
    unit: "grams",
    origin_plot: " 001a ",
    ...change,
  };
  return (
    seedImportTemplate +
    seedImportColumns.map((k) => JSON.stringify(Reflect.get(row, k) ?? "")).join(",") +
    "\n"
  );
}
it("keeps exact codes and origins, distinguishes blank from zero, and reads template header comments", () => {
  const parsed = parseSeedImport(csv());
  expect(parsed.errors).toEqual([]);
  expect(parsed.rows[0].errors).toEqual([]);
  expect(parsed.rows[0].fields).toMatchObject({
    lotCode: "001a",
    packetCode: "p-001",
    originPlot: " 001a ",
    amount: null,
    genotypeCode: null,
    originYear: null,
  });
  expect(parseSeedImport(csv({ opening_amount: "0" })).rows[0].fields?.amount).toBe("0");
  expect(parseSeedImport(csv({ opening_amount: "1.250" })).rows[0].fields?.amount).toBe("1.25");
  expect(parsed.rows[0].row).toBe(4);
});
it("reports row-level unit, amount, year, URL and shape errors without coercing", () => {
  for (const changes of [
    { unit: "" },
    { unit: "GRAMS" },
    { opening_amount: "1e2" },
    { opening_amount: "-1" },
    { opening_amount: "01" },
    { opening_amount: "0.0001" },
    { opening_amount: "1.2", unit: "seeds" },
    { origin_year: "0025" },
    { agreement_url: "javascript:alert(1)" },
  ]) {
    expect(parseSeedImport(csv(changes)).rows[0].errors.length).toBeGreaterThan(0);
  }
  expect(parseSeedImport(`${seedImportTemplate}a,b\n`).rows[0].errors).toContain(
    "Expected 16 columns",
  );
});
it("bounds files, rows and malformed CSV and does not treat code cells as comments", () => {
  expect(parseSeedImport("x".repeat(256 * 1024 + 1)).errors.length).toBeGreaterThan(0);
  expect(parseSeedImport(csv() + "a,b\n".repeat(1000)).errors.length).toBeGreaterThan(0);
  expect(parseSeedImport("wrong,headers\na,b\n").errors.length).toBeGreaterThan(0);
  expect(parseSeedImport(`${seedImportTemplate}"unterminated`).errors.length).toBeGreaterThan(0);
  expect(
    parseSeedImport(csv({ genotype_code: "#A", genotype_name: "Line" })).rows[0].fields
      ?.genotypeCode,
  ).toBe("#A");
});
it("accepts the 1000-row boundary without truncating the last record and bounds UTF-8 bytes", () => {
  const body = Array.from({ length: 1000 }, (_, i) =>
    seedImportColumns
      .map((k) =>
        JSON.stringify(
          k === "lot_code"
            ? `L-${i}`
            : k === "packet_code"
              ? `P-${i}`
              : k === "unit"
                ? "seeds"
                : "",
        ),
      )
      .join(","),
  ).join("\n");
  const boundary = parseSeedImport(`${seedImportTemplate}${body}\n`);
  expect(boundary.errors).toEqual([]);
  expect(boundary.rows).toHaveLength(1000);
  expect(boundary.rows[999].fields?.lotCode).toBe("L-999");
  expect(parseSeedImport("é".repeat(140000)).errors[0]).toContain("256 KiB");
});
