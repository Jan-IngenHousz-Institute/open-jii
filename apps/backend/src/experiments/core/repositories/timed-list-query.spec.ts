import { readFileSync, writeFileSync } from "node:fs";

import {
  READING_SERIES,
  READING_TIME,
  READING_VALUE,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { SqlQueryBuilder } from "../../../common/modules/databricks/services/query-builder/query-builder.base";
import type { QueryOrdering } from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import { assertFailure } from "../../../common/utils/fp-utils";
import { dataFixture } from "../../../test/data-fixtures";
import { expandTimedLists, READING_ORDER } from "./timed-list-query";

const metadata: ExperimentDataColumn[] = [
  { name: "burst", type_name: "ARRAY", type_text: "ARRAY<STRUCT<t: DOUBLE, v: DOUBLE>>" },
  { name: "leaf's", type_name: "ARRAY", type_text: "ARRAY<STRUCT<V: DOUBLE, T: DOUBLE>>" },
  { name: "plain", type_name: "ARRAY", type_text: "ARRAY<DOUBLE>" },
];
const columns = ["x", "ordinary", "second.value", "burst", "leaf's"];
const lists = { columns: ["burst", "leaf's"], includeRows: true };
const parent = `(
SELECT 1 AS id, '2' AS x, 42 AS ordinary, 84 AS \`second.value\`,
  array(named_struct('t', CAST(NULL AS DOUBLE), 'v', 9D), named_struct('t', 2D, 'v', 20D), named_struct('t', 1D, 'v', 10D)) AS burst,
  array(named_struct('V', 5D, 'T', 50D)) AS \`leaf's\`, true AS keep
UNION ALL SELECT 0, '10', 43, 85, array(named_struct('t', 1D, 'v', 40D), named_struct('t', 1D, 'v', 30D)), array(), true
UNION ALL SELECT 4, '2', 44, 86, array(), array(), true
UNION ALL SELECT 3, '3', 45, 87, array(), array(), true
UNION ALL SELECT 5, '9', 99, 99, array(named_struct('t', 999D, 'v', 999D)), array(), false
) parent`;

function warehouse(
  limit?: number,
  sort: QueryOrdering = { column: "x", mode: { kind: "numericString" } },
  timedOnly = false,
) {
  const selected = timedOnly ? ["burst"] : columns;
  const builder = new SqlQueryBuilder(columns)
    .select(selected)
    .from(`(SELECT *, named_struct('id', x) AS contributor FROM ${parent}) rows_with_contributor`)
    .where("keep = true");
  const ordering =
    limit === undefined
      ? undefined
      : { ...sort, rowId: sort.column === "id" ? undefined : "id", projectKeysAs: READING_ORDER };
  if (ordering) builder.orderBy(ordering);
  const result = expandTimedLists(
    { sql: builder.build(), columns: [], distinct: false },
    "warehouse",
    selected,
    timedOnly ? { columns: selected, includeRows: false } : lists,
    metadata,
    limit,
    ordering,
  );
  if (result.isFailure()) throw result.error;
  return result.value;
}

describe("timed list queries", () => {
  it("keeps filtering inside expansion and places the cap outside the union", () => {
    const query = warehouse(4);
    expect(query.sql).toContain("WHERE keep = true");
    expect(query.sql.match(/POSEXPLODE\(/g)).toHaveLength(2);
    expect(query.sql.match(/LIMIT/g)).toHaveLength(1);
    expect(query.sql).toMatch(/LIMIT 4$/);
    expect(query.sql).not.toContain("OVER (");
    expect(warehouse().sql).not.toContain("LIMIT");
    expect(warehouse().sql).not.toContain("ORDER BY");
    expect(warehouse().sql).not.toMatch(/POSEXPLODE|__openjii_reading_(position|order)/);
    expect(query.sql).toContain(
      "`__openjii_reading_order`.rowId ASC, `__openjii_reading_position`",
    );
  });

  it("keeps the warehouse SQL executed by the Spark parity test current", () => {
    const fixture = {
      full: warehouse(10).sql,
      capped: warehouse(5).sql,
      tied: warehouse(2, { column: "id" }, true).sql,
      contributor: warehouse(4, {
        column: "contributor.id",
        mode: { kind: "pseudonym", salt: "test" },
      }).sql,
      count: `SELECT COUNT(*) AS total FROM (${warehouse().sql}) counted`,
      expected: [
        ["2", 42, 84, "", null, null],
        ["2", 44, 86, "", null, null],
        ["3", 45, 87, "", null, null],
        ["10", 43, 85, "", null, null],
        ["2", 42, 84, "burst", 1, 10],
        ["10", 43, 85, "burst", 1, 40],
        ["10", 43, 85, "burst", 1, 30],
        ["2", 42, 84, "burst", 2, 20],
        ["2", 42, 84, "leaf's", 50, 5],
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
    expect(query.value.sql.match(/arrayEnumerate/g)).toHaveLength(2);
    expect(query.value.sql).toContain(
      "`__openjii_reading_position`, `__openjii_reading_value` ASC NULLS LAST",
    );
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

  it.each([READING_SERIES, READING_ORDER.toUpperCase()])(
    "rejects a column that would shadow the reading output or sort keys: %s",
    (name) => {
      const result = expandTimedLists(
        { sql: parent, columns: [], distinct: false },
        "warehouse",
        [...columns, name],
        lists,
        metadata,
      );
      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.message).toBe("Reading output names are reserved");
    },
  );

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
