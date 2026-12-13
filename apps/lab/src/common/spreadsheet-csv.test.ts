import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { expect, it } from "vitest";

import { spreadsheetCsv } from "./spreadsheet-csv.ts";

const previous = { header: true, escape_formulas: true };

it.each([
  "\ntext",
  "\n=1",
  " =1",
  " +plain",
  " -plain",
  " \t@a",
  "\uFEFF=1",
  " ＝1",
  " ＋1",
  " －1",
  " ＠a",
])("adds one apostrophe to %j", (value) => {
  const rows = [{ value }];
  expect(parse(stringify(rows, previous))).toEqual([["value"], [value]]);
  expect(parse(stringify(rows, spreadsheetCsv))).toEqual([["value"], [`'${value}`]]);
});

it("preserves ordinary cells, numbers and already protected prefixes byte for byte", () => {
  const rows = [
    "",
    " 001 ",
    "a,b",
    "a\nb",
    -2,
    "-2",
    "2026-12-01",
    "-text",
    "+text",
    "=1",
    "@text",
    "\ttext",
    "\rtext",
    "'=1",
    "\uFEFFtext",
  ].map((value) => ({ value }));
  expect(stringify(rows, spreadsheetCsv)).toBe(stringify(rows, previous));
});
