import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { seedImportColumns } from "../../modules/seeds/core/models/import.ts";
import { parseSeedImport } from "../../modules/seeds/infrastructure/adapters/import-parser.server.ts";
import { SeedImportPreviewTable } from "./import-preview.tsx";

it("shows row state/errors, exact identifiers and all fields as escaped text", () => {
  const fields = {
    lot_code: "001a",
    packet_code: "p-01",
    unit: "grams",
    origin_plot: " 001a ",
    agreement_summary: '<script>alert("fixture")</script>',
  };
  const text =
    seedImportColumns.join(",") +
    "\n" +
    seedImportColumns
      .map((k) => `"${String(Reflect.get(fields, k) ?? "").replaceAll('"', '""')}"`)
      .join(",");
  const row = parseSeedImport(text).rows[0];
  const html = renderToStaticMarkup(
    createElement(SeedImportPreviewTable, {
      rows: [
        {
          row: row.row,
          cells: row.cells,
          errors: ["Missing storage path"],
          state: "error",
          genotypeId: null,
          lotId: null,
          packetId: null,
          placeId: null,
        },
      ],
    }),
  );
  expect(html).toContain("001a");
  expect(html).toContain(" 001a ");
  expect(html).toContain("Missing storage path");
  expect(html).toContain("All fields for line");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
});
