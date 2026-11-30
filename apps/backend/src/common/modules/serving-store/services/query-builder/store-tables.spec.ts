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

const OUTER_SELECT = "\nSELECT\n";

/** A SELECT list's items, split at the commas outside every bracket and quoted text. */
function selectItems(list: string): string[] {
  const items: string[] = [];
  let item = "";
  let depth = 0;
  // Spark quotes text with either mark, and one mark inside the other is plain text.
  let openQuote: string | undefined;

  for (const character of list) {
    const isQuoted = openQuote !== undefined;
    if (isQuoted) {
      openQuote = character === openQuote ? undefined : openQuote;
    } else if (character === "'" || character === '"') {
      openQuote = character;
    } else if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
    }

    const isSeparator = character === "," && depth === 0 && !isQuoted;
    if (isSeparator) {
      items.push(item);
      item = "";
    } else {
      item += character;
    }
  }

  return [...items, item].map((text) => text.trim());
}

/**
 * The names the warehouse view's outer SELECT gives its columns, in its order. An item whose name
 * cannot be read fails, so no column goes unpinned.
 */
function viewColumns(file: string): string[] {
  const sql = readFileSync(resolve(VIEWS, file), "utf-8");
  const start = sql.lastIndexOf(OUTER_SELECT);
  const end = sql.lastIndexOf("\nFROM ");
  if (start === -1 || end < start) {
    throw new Error(`${file} has no outer SELECT to read`);
  }

  const list = sql
    .slice(start + OUTER_SELECT.length, end)
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

  return selectItems(list).map((item) => {
    const name = /^(?:\w+\.)?`?(\w+)`?$/.exec(item) ?? /\sAS\s+`?(\w+)`?$/.exec(item);
    if (name === null) {
      throw new Error(`${file} selects a column whose name cannot be read: ${item}`);
    }
    return name[1];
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

    expect(table.columns.map(({ name }) => name)).toEqual(shown);
  });
});
