import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { z } from "zod";

import { spreadsheetCsv } from "../../../../common/spreadsheet-csv.ts";
import type { RegisterRow } from "../../core/models/register-row.ts";
import { registerInput } from "../../core/models/workflow.ts";
export function parseImport(
  text: string,
  format: "single" | "kit" | "calibration-rig",
  locations: { id: string; name: string }[],
) {
  const rows = z.array(z.record(z.string(), z.string())).parse(
    parse(text, {
      columns: true,
      bom: true,
      skip_empty_lines: true,
      trim: true,
      max_record_size: 100000,
    }),
  );
  if (!rows.length || rows.length > 1000)
    throw new Error("CSV must contain between 1 and 1000 data rows");
  const result: z.infer<typeof registerInput>[] = [];
  for (const [index, row] of rows.entries()) {
    let fieldValues: unknown = {};
    try {
      fieldValues = JSON.parse(row.field_values || "{}");
    } catch {
      throw new Error(`CSV row ${index + 2}: field_values must be a JSON object`);
    }
    const exactHome = locations.find((place) => place.id === row.home_location);
    const matchingNames = locations.filter((place) => place.name === row.home_location);
    if (row.home_location && !exactHome && matchingNames.length > 1)
      throw new Error(
        `CSV row ${index + 2}: home location name is ambiguous; use the location UUID`,
      );
    const home = exactHome ?? matchingNames[0];
    if (row.home_location && !home)
      throw new Error(`CSV row ${index + 2}: home location was not found`);
    const common = {
      fieldValues,
      homeLocationId: home?.id ?? null,
      notes: row.notes ?? "",
      hwRevision: row.hw_revision ?? "",
      fwVersion: row.fw_version ?? "",
      supplier: row.supplier ?? "",
      purchaseDate: row.purchase_date || null,
    };
    if (format === "kit") {
      if (!row.ambyte_serial || !row.ambit_serials)
        throw new Error(`CSV row ${index + 2}: ambyte_serial and ambit_serials are required`);
      result.push(
        registerInput.parse({
          ...common,
          typeKey: "ambyte",
          serialNumber: row.ambyte_serial,
        }),
      );
      for (const serial of row.ambit_serials
        .split(/[;\n]+/)
        .map((value) => value.trim())
        .filter(Boolean))
        result.push(
          registerInput.parse({
            ...common,
            typeKey: "ambit",
            serialNumber: serial,
            parentSerial: row.ambyte_serial,
          }),
        );
    } else
      result.push(
        registerInput.parse({
          ...common,
          typeKey: format === "calibration-rig" ? "ambit" : row.type,
          serialNumber: row.serial_number || row.device_id,
          source: format === "calibration-rig" ? "calibration-rig" : "standard",
        }),
      );
  }
  return result;
}
export function exportCsv(units: RegisterRow[]) {
  return stringify(
    units.map((unit) => ({
      asset_tag: unit.assetTag,
      type: unit.typeKey,
      serial_number: unit.serialNumber,
      field_values: JSON.stringify(unit.fieldValues),
      status: unit.status,
      holder: unit.holder,
      project: unit.project,
      location: unit.location,
      expected_return: unit.allocation?.expectedEndAt?.toISOString() ?? "",
      last_seen: unit.lastSeenAt?.toISOString() ?? "",
      firmware: unit.fwVersion ?? "",
      attention: unit.attention.join("; "),
    })),
    spreadsheetCsv,
  );
}
