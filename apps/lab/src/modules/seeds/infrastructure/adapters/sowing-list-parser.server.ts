import { parse } from "csv-parse/sync";
import { z } from "zod";

import { SeedError } from "../../core/models/seed-error.ts";
import { SOWING_LIST_MAX_BYTES, SOWING_LIST_MAX_ROWS } from "../../core/models/sowing-list.ts";
import type { SowingListRow } from "../../core/models/sowing-list.ts";

const required = ["plot_identifier", "replicate", "lot_code", "amount"];
export function parseSowingList(csv: string): SowingListRow[] {
  if (Buffer.byteLength(csv) > SOWING_LIST_MAX_BYTES)
    throw new SeedError("The CSV must be at most 200 KB.");
  let records: string[][];
  try {
    records = z.array(z.array(z.string())).parse(
      parse(csv, {
        bom: true,
        skip_empty_lines: true,
        max_record_size: 5000,
      }),
    );
  } catch {
    throw new SeedError(
      "The CSV has malformed rows or quotes. Export a comma-separated CSV with one header row.",
    );
  }
  const [headers, ...rows] = records;
  if (
    !headers ||
    new Set(headers).size !== headers.length ||
    required.some((h) => !headers.includes(h)) ||
    headers.some((h) => ![...required, "packet_code"].includes(h))
  )
    throw new SeedError(
      "Use plot_identifier,replicate,lot_code,amount and optional packet_code headers, each once.",
    );
  if (!rows.length || rows.length > SOWING_LIST_MAX_ROWS)
    throw new SeedError("Upload between 1 and 200 sowing rows. Nothing was imported.");
  return rows.map((cells, index) => {
    const cell = (header: string) => cells[headers.indexOf(header)] ?? "";
    return {
      row: index + 2,
      identifier: cell("plot_identifier"),
      replicate: cell("replicate"),
      lotCode: cell("lot_code").trim(),
      packetCode: cell("packet_code").trim(),
      amount: cell("amount").trim(),
    };
  });
}
