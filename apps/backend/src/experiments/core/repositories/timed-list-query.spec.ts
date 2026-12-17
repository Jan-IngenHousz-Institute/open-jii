import { readFileSync, writeFileSync } from "node:fs";

import {
  READING_SERIES,
  READING_TIME,
  READING_VALUE,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { dataFixture } from "../../../test/data-fixtures";
import { expandTimedLists } from "./timed-list-query";

const metadata: ExperimentDataColumn[] = [
  { name: "burst", type_name: "ARRAY", type_text: "ARRAY<STRUCT<t: DOUBLE, v: DOUBLE>>" },
  { name: "other", type_name: "ARRAY", type_text: "ARRAY<STRUCT<V: DOUBLE, T: DOUBLE>>" },
  { name: "plain", type_name: "ARRAY", type_text: "ARRAY<DOUBLE>" },
];
const columns = ["x", "ordinary", "second.value", "burst", "other"];
const lists = { columns: ["burst", "other"], includeRows: true };
const parent = `SELECT * FROM (
SELECT 900 AS x, 42 AS ordinary, 84 AS \`second.value\`,
  array(named_struct('t', 2D, 'v', 20D), named_struct('t', 1D, 'v', 10D)) AS burst,
  array(named_struct('V', 5D, 'T', 50D)) AS other, true AS keep
UNION ALL SELECT 901, 43, 85, array(), array(), true
UNION ALL SELECT 999, 99, 99, array(named_struct('t', 999D, 'v', 999D)), array(), false
) parent WHERE keep = true`;

function warehouse(limit?: number) {
  const result = expandTimedLists(
    { sql: parent, columns: [], distinct: false },
    "warehouse",
    columns,
    lists,
    metadata,
    limit,
    { column: "x" },
  );
  if (result.isFailure()) throw result.error;
  return result.value;
}

describe("timed list queries", () => {
  it("keeps filtering inside expansion and places the cap outside the union", () => {
    const query = warehouse(4);
    expect(query.sql).toContain("WHERE keep = true");
    expect(query.sql.match(/EXPLODE\(/g)).toHaveLength(2);
    expect(query.sql.match(/LIMIT/g)).toHaveLength(1);
    expect(query.sql).toMatch(/LIMIT 4$/);
    expect(warehouse().sql).not.toContain("LIMIT");
  });

  it("keeps the warehouse SQL executed by the Spark parity test current", () => {
    const fixture = {
      full: warehouse().sql,
      capped: warehouse(4).sql,
      count: `SELECT COUNT(*) AS total FROM (${warehouse().sql}) counted`,
      expected: [
        [900, 42, 84, "", null, null],
        [901, 43, 85, "", null, null],
        [900, 42, 84, "burst", 1, 10],
        [900, 42, 84, "burst", 2, 20],
        [900, 42, 84, "other", 50, 5],
      ],
    };
    const path = dataFixture("timed-list-queries.json");
    if (process.env.WRITE_TIMED_LIST_QUERIES === "1")
      writeFileSync(path, `${JSON.stringify(fixture, null, 2)}\n`);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(fixture);
  });

  it("projects numeric points and context for the store decoder, retaining field case", () => {
    const query = expandTimedLists(
      {
        sql: "SELECT * FROM filtered_rows",
        columns: columns.map((name) => ({ name, type: "STRING" })),
        distinct: false,
        experiment: "e",
      },
      "store",
      columns,
      lists,
      metadata,
      4,
    );
    if (query.isFailure()) throw query.error;
    expect(query.value.sql.match(/ARRAY JOIN/g)).toHaveLength(2);
    expect(query.value.sql).toContain("'T', 'Nullable(Float64)'");
    expect(query.value.experiment).toBe("e");
    expect(query.value.columns).toEqual([
      ...columns.slice(0, 3).map((name) => ({ name, type: "STRING" })),
      { name: READING_SERIES, type: "STRING" },
      { name: READING_TIME, type: "DOUBLE" },
      { name: READING_VALUE, type: "DOUBLE" },
    ]);
  });

  it("excludes regular rows for a list-only chart", () => {
    const query = expandTimedLists(
      { sql: parent, columns: [], distinct: false },
      "warehouse",
      columns,
      { ...lists, includeRows: false },
      metadata,
    );
    if (query.isFailure()) throw query.error;
    expect(query.value.sql).not.toContain("'' AS `__openjii_reading_series`");
  });

  it.each(["plain", "missing", "burst' OR true"])(
    "rejects an untyped or unselected list: %s",
    (column) => {
      const query = expandTimedLists(
        { sql: parent, columns: [], distinct: false },
        "warehouse",
        [...columns, "plain"],
        { columns: [column], includeRows: false },
        metadata,
      );
      expect(query.isFailure()).toBe(true);
    },
  );
});
