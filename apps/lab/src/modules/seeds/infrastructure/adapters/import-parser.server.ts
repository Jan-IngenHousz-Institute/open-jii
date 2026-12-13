import { parse } from "csv-parse/sync";
import { createHash } from "node:crypto";
import { z } from "zod";

import {
  SEED_IMPORT_BYTES,
  SEED_IMPORT_ROWS,
  seedImportColumns,
} from "../../core/models/import.ts";
import type {
  ParsedSeedImportRow,
  SeedImportCells,
  SeedImportFields,
} from "../../core/models/import.ts";
import { formatSeedAmount, parseSeedAmount } from "../../core/rules/seed-amount.ts";

export function importHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
const optional = (value: string) => (value.trim() === "" ? null : value);
export function parseSeedImport(text: string) {
  const digest = importHash(text);
  const failed = (message: string) => ({
    digest,
    errors: [message],
    rows: [] as ParsedSeedImportRow[],
  });
  if (Buffer.byteLength(text) > SEED_IMPORT_BYTES || Buffer.from(text).toString("utf8") !== text)
    return failed("Use a UTF-8 CSV file of at most 256 KiB");
  // Comments are permitted only before the header; a code beginning # is data.
  const source = text.replace(/^\uFEFF/, "");
  const comment = source.match(/^(?:#[^\r\n]*(?:\r?\n|$))*/)?.[0] ?? "";
  const offset = (comment.match(/\n/g) ?? []).length;
  let records: { record: string[]; info: { lines: number } }[];
  try {
    const raw: unknown = parse(source.slice(comment.length), {
      info: true,
      to: SEED_IMPORT_ROWS + 2,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: SEED_IMPORT_BYTES,
    });
    records = z
      .array(
        z.object({
          record: z.array(z.string()),
          info: z.object({ lines: z.number().int() }),
        }),
      )
      .parse(raw);
  } catch {
    return failed("CSV could not be read; check quoting and use the template");
  }
  const header = records.shift()?.record;
  if (!header || JSON.stringify(header) !== JSON.stringify(seedImportColumns))
    return failed("Use the 16 template columns in the documented order");
  if (!records.length || records.length > SEED_IMPORT_ROWS)
    return failed("Import between 1 and 1000 data rows");
  const rows = records.map(({ record, info }): ParsedSeedImportRow => {
    const cells = Object.fromEntries(
      seedImportColumns.map((k, i) => [k, record[i] ?? ""]),
    ) as SeedImportCells;
    const errors: string[] = [];
    const result = {
      row: info.lines + offset,
      cells,
      errors,
      fields: null as SeedImportFields | null,
    };
    if (record.length !== seedImportColumns.length) {
      errors.push("Expected 16 columns");
      return result;
    }
    for (const [key, value] of Object.entries(cells)) {
      if (
        value.length > 2000 ||
        [...value].some((c) => {
          const n = c.charCodeAt(0);
          return (n < 32 && ![9, 10, 13].includes(n)) || n === 127;
        })
      )
        errors.push(`${key}: use at most 2000 characters without control characters`);
    }
    for (const key of ["lot_code", "packet_code"] as const)
      if (!cells[key].trim() || cells[key].length > 200)
        errors.push(`${key} is required (at most 200 characters)`);
    if (cells.genotype_code.length > 200 || cells.genotype_name.length > 200)
      errors.push("Genotype code/name must be at most 200 characters");
    if (cells.unit !== "grams" && cells.unit !== "seeds")
      errors.push("unit is required: grams or seeds");
    const unit = cells.unit === "seeds" ? "seeds" : "grams";
    let amount = optional(cells.opening_amount);
    if (amount !== null) {
      try {
        amount = formatSeedAmount(parseSeedAmount(amount, unit), unit);
      } catch {
        errors.push(
          "opening_amount: use a nonnegative decimal (grams: at most 3 decimals; seeds: whole numbers), without signs or exponents",
        );
      }
    }
    const year = optional(cells.origin_year);
    if (year !== null && !/^[1-9][0-9]{0,3}$/.test(year))
      errors.push("origin_year must be 1–9999 or blank");
    const url = optional(cells.agreement_url);
    if (url !== null && (!z.url().safeParse(url).success || !/^https?:\/\//i.test(url)))
      errors.push("agreement_url must be an HTTP or HTTPS URL or blank");
    const genotypeCode = optional(cells.genotype_code),
      genotypeName = optional(cells.genotype_name);
    if (genotypeName && !genotypeCode)
      errors.push("genotype_code is required when genotype_name is supplied");
    const room = optional(cells.storage_room),
      cabinet = optional(cells.storage_cabinet),
      box = optional(cells.storage_box);
    if ((cabinet && !room) || (box && !cabinet))
      errors.push("Storage requires a complete room / cabinet / box path");
    if (!errors.length)
      result.fields = {
        genotypeCode,
        genotypeName,
        lotCode: cells.lot_code,
        packetCode: cells.packet_code,
        unit,
        amount,
        originTrial: optional(cells.origin_trial),
        originYear: year === null ? null : Number(year),
        originSite: optional(cells.origin_site),
        originPlot: optional(cells.origin_plot),
        originReplicate: optional(cells.origin_replicate),
        agreementSummary: optional(cells.agreement_summary),
        agreementUrl: url,
        room,
        cabinet,
        box,
      };
    return result;
  });
  return { digest, errors: [] as string[], rows };
}
