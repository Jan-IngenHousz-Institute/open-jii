import { stringify } from "csv-stringify/sync";

import { SeedError } from "../../core/models/seed-error.ts";

// This allowlist is shared by every trial CSV row kind. Unknown properties never
// reach the file, even when a trusted projector retains additional join fields.
export const seedTrialCsvColumns = [
  "record_kind",
  "trial_code",
  "plot_id",
  "replicate",
  "sowing_id",
  "sowing_state",
  "sown_on",
  "sown_lot_code",
  "sown_packet_code",
  "sown_amount",
  "sown_unit",
  "harvest_id",
  "harvest_date",
  "harvest_lot_code",
  "harvest_packet_code",
  "harvest_amount",
  "harvest_unit",
  "observation_id",
  "observation_type",
  "observation_version",
  "observed_on",
  "observation_value",
  "observation_numeric_value",
  "observation_method",
  "observation_state",
  "corrects_observation_id",
  "observation_reason",
] as const;
export type SeedTrialCsvRow = Partial<Record<(typeof seedTrialCsvColumns)[number], string>> & {
  record_kind: "sowing" | "harvest" | "observation";
};
export const seedTrialCsvLimits = {
  rows: 20000,
  textBytes: 2000000,
  fileBytes: 4000000,
} as const;

// csv-stringify also escapes formula prefixes. Cover a leading line-feed and
// whitespace-obscured formulas before handing it the cells. Quoting alone does
// not keep spreadsheet applications from evaluating a formula.
function spreadsheetCell(value: string) {
  return /^(?:[ \t\r\n\uFEFF]*[=+\-@＝＋－＠]|[\t\r\n])/u.test(value) ? `'${value}` : value;
}
export function seedTrialCsv(rows: readonly SeedTrialCsvRow[]) {
  if (rows.length > seedTrialCsvLimits.rows)
    throw new SeedError("Trial CSV exceeds 20,000 rows. Export a smaller trial.");
  let bytes = 0;
  const cells = rows.map((row) =>
    seedTrialCsvColumns.map((column) => {
      const value = row[column] ?? "";
      bytes += Buffer.byteLength(value, "utf8");
      if (bytes > seedTrialCsvLimits.textBytes)
        throw new SeedError("Trial CSV exceeds 2 MB of text. Export a smaller trial.");
      return spreadsheetCell(value);
    }),
  );
  const csv = stringify(cells, {
    header: true,
    columns: [...seedTrialCsvColumns],
    quoted: true,
    escape_formulas: true,
    record_delimiter: "\r\n",
  });
  if (Buffer.byteLength(csv, "utf8") > seedTrialCsvLimits.fileBytes)
    throw new SeedError("Trial CSV exceeds the 4 MB download limit.");
  return csv;
}
