import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

import {
  minimalMetadataFields,
  prepareSeedMetadataInput,
  seedMetadataFields,
} from "../../core/models/metadata.ts";
import { orderedMetadataFields } from "../../core/rules/metadata-fields.ts";
import { seedMetadataWorkbook } from "./metadata-workbook.server.ts";
import type { SeedMetadataRow } from "./metadata-workbook.server.ts";

const excelRequire = createRequire(createRequire(import.meta.url).resolve("exceljs/package.json"));
interface Zip {
  files: Record<string, unknown>;
  file(name: string): { async(type: "string"): Promise<string> } | null;
}
const row = (plot: string): SeedMetadataRow => ({
  plot_id: plot,
  lot_code: "LOT-001",
  sowing_state: "confirmed",
  genotype_code: "G-001",
  genotype: "Line",
  origin_trial: "Trial",
  origin_year: "2026",
  origin_site: "Site",
  origin_plot: " 001 ",
  origin_replicate: "01",
  sowing_date: "2026-11-13",
  trial_code: "T-001",
  replicate: "00",
});
it("writes literal string cells and first-row underscore headers that survive the importer’s ExcelJS read", async () => {
  const identifiers = [
    "001",
    "A 01",
    " A01",
    "A",
    "a",
    "=1+1",
    "+x",
    "-1",
    "@a",
    "https://example.test",
  ];
  const bytes = await seedMetadataWorkbook(identifiers.map(row), [...seedMetadataFields]);
  const zip: Zip = await excelRequire("jszip").loadAsync(bytes);
  const xml = await zip.file("xl/worksheets/sheet1.xml")?.async("string");
  expect(xml).toBeDefined();
  expect(xml).not.toMatch(
    /<(?:\w+:)?(?:f|hyperlinks?|conditionalFormatting|cfRule|extLst)(?:\s|>)/,
  );
  expect(Object.keys(zip.files)).not.toContain("xl/worksheets/_rels/sheet1.xml.rels");
  const cells = [...(xml ?? "").matchAll(/<c\b([^>]*)>/g)];
  expect(cells).toHaveLength((identifiers.length + 1) * seedMetadataFields.length);
  for (const cell of cells) expect(cell[1]).toMatch(/\bt="(?:s|inlineStr)"/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Metadata"]);
  const sheet = workbook.worksheets[0];
  expect(sheet.getRow(1).values).toEqual([undefined, ...seedMetadataFields]);
  for (let i = 0; i < identifiers.length; i++) {
    expect(sheet.getCell(i + 2, 1).value).toBe(identifiers[i]);
    for (let column = 1; column <= seedMetadataFields.length; column++) {
      expect(sheet.getCell(i + 2, column).type).toBe(ExcelJS.ValueType.String);
      expect(sheet.getCell(i + 2, column).numFmt).toBe("@");
    }
  }
  expect(sheet.getCell("H2").value).toBe("Site");
  expect(sheet.getCell("K2").value).toBe("2026-11-13");
});
it("uses no conditional formatting, keeping ExcelJS’s only UUID consumer unreachable", async () => {
  const excelPackage = excelRequire("./package.json");
  expect(excelPackage.version).toBe("4.4.0");
  expect(excelPackage.dependencies.uuid).toBe("^8.3.0");
  expect(excelRequire("uuid/package.json").version).toBe("8.3.2");
  const consumer = readFileSync(
    excelRequire.resolve("./lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js"),
    "utf8",
  );
  expect(consumer).toContain("const {v4: uuidv4} = require('uuid')");
  const calls = [...consumer.matchAll(/\buuidv4\(([^)]*)\)/g)];
  expect(calls).toHaveLength(2);
  for (const call of calls) expect(call[1].trim()).toBe("");
  const bytes = await seedMetadataWorkbook([row("001")], minimalMetadataFields);
  const zip: Zip = await excelRequire("jszip").loadAsync(bytes);
  for (const path of Object.keys(zip.files).filter((path) =>
    /^xl\/worksheets\/sheet\d+\.xml$/.test(path),
  )) {
    expect(await zip.file(path)?.async("string")).not.toMatch(
      /conditionalFormatting|cfRule|x14:|<f[\s>]|hyperlink/,
    );
  }
});
it("rejects unsafe shapes and oversize data without changing exact values", async () => {
  expect(
    prepareSeedMetadataInput.safeParse({
      trialId: "x",
      fields: ["plot_id", "notes"],
    }).success,
  ).toBe(false);
  expect(() => orderedMetadataFields(["plot_id", "lot_code", "sowing_state", "plot_id"])).toThrow();
  expect(() => orderedMetadataFields(["plot_id", "lot_code", "genotype"])).toThrow();
  await expect(seedMetadataWorkbook([], minimalMetadataFields)).rejects.toThrow("no eligible");
  await expect(
    seedMetadataWorkbook([row("a".repeat(32768))], minimalMetadataFields),
  ).rejects.toThrow("represented exactly");
  await expect(
    seedMetadataWorkbook([row("bad\u0000value")], minimalMetadataFields),
  ).rejects.toThrow("represented exactly");
  await expect(
    seedMetadataWorkbook(
      Array.from({ length: 5001 }, () => row("001")),
      minimalMetadataFields,
    ),
  ).rejects.toThrow("limit");
});
