import { parse } from "csv-parse/sync";
import { describe, expect, it } from "vitest";

import { seedTrialCsv, seedTrialCsvColumns, seedTrialCsvLimits } from "./trial-csv.server.ts";
import type { SeedTrialCsvRow } from "./trial-csv.server.ts";

describe("trial CSV", () => {
  it("writes one fixed header and preserves exact identifiers and multiline quoted cells", () => {
    const row = {
      record_kind: "sowing",
      plot_id: " 001 ",
      replicate: "01",
      observation_value: 'one, "two"\nthree',
      actorId: "private",
      organizationId: "private",
    } as const;
    const csv = seedTrialCsv([row]);
    const rows = parse<Record<string, string>>(csv, { columns: true });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      plot_id: " 001 ",
      replicate: "01",
      observation_value: 'one, "two"\nthree',
    });
    expect(Object.keys(rows[0])).toEqual(seedTrialCsvColumns);
    expect(csv).not.toContain("private");
    expect(parse(seedTrialCsv([]))).toEqual([[...seedTrialCsvColumns]]);
  });
  it.each([
    "=1+1",
    "+SUM(1,2)",
    "-1+1",
    "@SUM(1,2)",
    "\ttext",
    "\rtext",
    "\ntext",
    " =1+1",
    " \n@SUM(1,2)",
    "＝1+1",
    "＋1",
    "－1",
    "＠test",
  ])("escapes a spreadsheet cell beginning %j", (value) => {
    const [row] = parse<Record<string, string>>(
      seedTrialCsv([{ record_kind: "observation", observation_value: value }]),
      { columns: true },
    );
    expect(row.observation_value).toBe(`'${value}`);
  });
  it("retains explicit unknown, zero, cancellation and correction state", () => {
    const [unknown, zero, corrected] = parse<Record<string, string>>(
      seedTrialCsv([
        {
          record_kind: "harvest",
          harvest_amount: "",
          sowing_state: "cancelled",
        },
        {
          record_kind: "harvest",
          harvest_amount: "0",
          sowing_state: "confirmed",
        },
        {
          record_kind: "observation",
          observation_state: "corrected",
          corrects_observation_id: "prior",
        },
      ]),
      { columns: true },
    );
    expect(unknown).toMatchObject({
      harvest_amount: "",
      sowing_state: "cancelled",
    });
    expect(zero.harvest_amount).toBe("0");
    expect(corrected).toMatchObject({
      observation_state: "corrected",
      corrects_observation_id: "prior",
    });
  });
  it("bounds rows, UTF-8 text and the final quoted download", () => {
    const row: SeedTrialCsvRow = { record_kind: "sowing" };
    expect(() =>
      seedTrialCsv(Array.from({ length: seedTrialCsvLimits.rows + 1 }, () => row)),
    ).toThrow("20,000");
    expect(() =>
      seedTrialCsv([{ ...row, plot_id: "é".repeat(seedTrialCsvLimits.textBytes / 2) }]),
    ).toThrow("2 MB");
    // Quotes double in CSV, so raw text can fit while the file does not.
    expect(() =>
      seedTrialCsv(
        Array.from({ length: 18000 }, () => ({
          ...row,
          plot_id: '"'.repeat(100),
        })),
      ),
    ).toThrow("4 MB");
  });
});
