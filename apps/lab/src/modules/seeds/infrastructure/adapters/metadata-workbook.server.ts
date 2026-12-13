import ExcelJS from "exceljs";

import {
  MAX_METADATA_PLOTS,
  MAX_METADATA_TEXT_BYTES,
  MAX_METADATA_WORKBOOK_BYTES,
} from "../../core/models/metadata.ts";
import type { SeedMetadataField } from "../../core/models/metadata.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { orderedMetadataFields } from "../../core/rules/metadata-fields.ts";

export type SeedMetadataRow = Record<SeedMetadataField, string>;
function invalidXml(value: string) {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 65534 || code === 65535)
      return true;
  }
  return false;
}
export async function seedMetadataWorkbook(rows: SeedMetadataRow[], selected: SeedMetadataField[]) {
  const fields = orderedMetadataFields(selected);
  if (!rows.length) throw new SeedError("This trial has no eligible confirmed sowings to export.");
  if (rows.length > MAX_METADATA_PLOTS)
    throw new SeedError("This trial exceeds the metadata export limit.");
  let bytes = 0;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "";
  workbook.lastModifiedBy = "";
  workbook.created = new Date(0);
  workbook.modified = new Date(0);
  const sheet = workbook.addWorksheet("Metadata");
  for (const values of [fields, ...rows.map((row) => fields.map((key) => row[key]))]) {
    const row = sheet.addRow([]);
    for (let index = 0; index < values.length; index++) {
      const value = values[index];
      if (typeof value !== "string" || value.length > 32767 || invalidXml(value))
        throw new SeedError("A metadata value cannot be represented exactly in Excel.");
      bytes += Buffer.byteLength(value, "utf8");
      if (bytes > MAX_METADATA_TEXT_BYTES)
        throw new SeedError("This trial exceeds the metadata export limit.");
      const cell = row.getCell(index + 1);
      // XLSX string values are inert even when they begin with =,+,-,@.
      // CSV apostrophe prefixes would change the exact experiment join key.
      cell.value = value;
      cell.numFmt = "@";
    }
  }
  const result = Buffer.from(await workbook.xlsx.writeBuffer());
  if (result.byteLength > MAX_METADATA_WORKBOOK_BYTES)
    throw new SeedError("This trial exceeds the metadata export limit.");
  return result;
}
