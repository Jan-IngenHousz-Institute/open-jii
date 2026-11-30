import { readFileSync } from "fs";
import { resolve } from "path";

import { MACRO_RESULTS_TABLE, MEASUREMENTS_TABLE, UPLOADS_TABLE } from "./store-tables";
import type { StoreTable } from "./store-tables";

const VIEWS = resolve(__dirname, "../../../../../../../data/src/views");

/**
 * The view's columns the store reads no column for: the device's client id, which a page shows as
 * the device, and the phone's annotations, which the store holds as the annotations column itself.
 */
const HELD_ELSEWHERE = ["client_id", "payload_annotations"];

/** The names the warehouse view's outer SELECT gives its columns, in its order. */
function viewColumns(file: string): string[] {
  const sql = readFileSync(resolve(VIEWS, file), "utf-8");
  const outerSelect = sql.slice(sql.lastIndexOf("\nSELECT\n"), sql.lastIndexOf("\nFROM "));

  return outerSelect.split("\n").flatMap((line) => {
    const name = /^ {2}\w+\.(\w+),?$/.exec(line) ?? / AS (\w+),?$/.exec(line);
    return name === null ? [] : [name[1]];
  });
}

describe("StoreTables", () => {
  const tables: [string, StoreTable][] = [
    ["enriched_experiment_raw_data.sql", MEASUREMENTS_TABLE],
    ["enriched_experiment_macro_data.sql", MACRO_RESULTS_TABLE],
    ["enriched_experiment_uploaded_data.sql", UPLOADS_TABLE],
  ];

  it.each(tables)("names every column %s shows, in the view's order", (file, table) => {
    const shown = viewColumns(file).filter((name) => !HELD_ELSEWHERE.includes(name));

    expect(shown.length).toBeGreaterThan(0);
    expect(table.columns.map(({ name }) => name)).toEqual(shown);
  });
});
