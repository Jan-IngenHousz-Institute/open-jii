import { parse } from "csv-parse/sync";
import { expect, it } from "vitest";
import { z } from "zod";

import type { SeedLabel } from "../../core/models/label.ts";
import { seedLabelCsv, seedLabelSheet } from "./label-print.server.tsx";

const label: SeedLabel = {
  packetId: "1e801ce0-7f4f-4c62-b6c0-652d98c06b48",
  packetCode: "P-000001",
  labelCode: "S0123ABYZ",
  scanText: "https://lab.openjii.org/l/S0123ABYZ",
  lot: { id: "376b0d50-41ce-46dd-b058-47e809a289cc", code: "L-000001" },
  genotype: {
    code: "G-000001",
    name: '<img src="https://evil.invalid" onerror="alert(1)">',
  },
  originPlot: "0007",
};
it("downloads a standalone A4 sheet with real QR SVGs and escaped recorded text", () => {
  const sheet = seedLabelSheet([label]);
  expect(sheet).toContain("<!doctype html>");
  expect(sheet).toContain("size:A4");
  expect(sheet).toContain("<svg");
  expect(sheet).toContain("<path");
  expect(sheet).toContain("L-000001");
  expect(sheet).toContain("0007");
  expect(sheet).toContain("S0123ABYZ");
  expect(sheet).toContain("&lt;img");
  expect(sheet).not.toContain("<img");
  expect(sheet).not.toContain("<script");
  expect(sheet).not.toContain('src="https://evil.invalid"');
});
it("keeps complete scan text and exact plot text in a formula-safe CSV list", () => {
  const csv = seedLabelCsv([label, { ...label, packetCode: "P-000002", originPlot: "=FORMULA()" }]);
  const rows = z.array(z.record(z.string(), z.string())).parse(parse(csv, { columns: true }));
  expect(rows[0]).toMatchObject({
    packet_code: "P-000001",
    lot_code: "L-000001",
    origin_plot: "0007",
    scan_text: label.scanText,
    genotype: label.genotype?.name,
  });
  expect(rows[1].origin_plot).toBe("'=FORMULA()");
  expect(seedLabelCsv([]).trim().split("\n")).toHaveLength(1);
});
