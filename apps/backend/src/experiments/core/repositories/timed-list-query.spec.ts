import { readFileSync, writeFileSync } from "node:fs";

import {
  READING_SERIES,
  READING_TIME,
  READING_VALUE,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { SqlQueryBuilder } from "../../../common/modules/databricks/services/query-builder/query-builder.base";
import type { QueryOrdering } from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import { warehouseTimedListsQuery } from "../../../common/modules/databricks/services/query-builder/timed-lists-query";
import { storeTimedListsQuery } from "../../../common/modules/serving-store/services/query-builder/timed-lists-query";
import { assertFailure } from "../../../common/utils/fp-utils";
import { dataFixture } from "../../../test/data-fixtures";
import {
  READING_ORDER,
  READING_PARENT_TIME,
  READING_PARENT_X,
} from "../ports/experiment-table-reads.port";
import { timedListRead } from "./timed-list-query";

const metadata: ExperimentDataColumn[] = [
  { name: "burst", type_name: "ARRAY", type_text: "ARRAY<STRUCT<t: DOUBLE, v: DOUBLE>>" },
  { name: "leaf's", type_name: "ARRAY", type_text: "ARRAY<STRUCT<V: DOUBLE, T: DOUBLE>>" },
  { name: "plain", type_name: "ARRAY", type_text: "ARRAY<DOUBLE>" },
];
const queryInput = { sql: "SELECT * FROM filtered_rows", columns: [], distinct: false };
const columns = ["x", "ordinary", "second.value", "burst", "leaf's"];
const lists = { columns: ["burst", "leaf's"], includeRows: true };
const burstWithRows = { columns: ["burst"], includeRows: true };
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
    .from(
      `(SELECT *, named_struct('id', x) AS contributor, if(id = 1, double('NaN'), 1D) AS height FROM ${parent}) rows_with_contributor`,
    )
    .where("keep = true");
  const ordering =
    limit === undefined
      ? undefined
      : { ...sort, rowId: sort.column === "id" ? undefined : "id", projectKeysAs: READING_ORDER };
  if (ordering) builder.orderBy(ordering);
  const result = timedListRead(
    selected,
    timedOnly ? { columns: selected, includeRows: false } : lists,
    metadata,
    limit,
    ordering,
  );
  if (result.isFailure()) throw result.error;
  return warehouseTimedListsQuery(
    { sql: builder.build(), columns: [], distinct: false },
    result.value,
  );
}

function days(limit?: number, type: "TIMESTAMP" | "DATE" = "TIMESTAMP") {
  const parentSql = `SELECT days.id, reference.ordinary,
      array(named_struct('t', days.t, 'v', 1D)) AS burst,
      array(named_struct('V', 2D, 'T', days.t)) AS \`leaf's\`
      ${limit === undefined ? "" : `, named_struct('value', CAST(timestamp_millis(days.t) AS ${type}), 'rowId', days.id) AS ${READING_ORDER}`}
    FROM (SELECT id, 1798761600000L + (id-1)*86400000L AS t FROM range(1,4)) AS days
    LEFT JOIN (SELECT id, id * 10 AS ordinary FROM range(1,4)) AS reference ON days.id = reference.id`;
  const plan = timedListRead(
    ["id", "ordinary", "burst", "leaf's"],
    lists,
    [...metadata, { name: "day", type_name: type, type_text: type }],
    limit,
    limit === undefined ? undefined : { column: "day", rowId: "id" },
  );
  if (plan.isFailure()) throw plan.error;
  return warehouseTimedListsQuery({ sql: parentSql, columns: [], distinct: false }, plan.value).sql;
}

function cappedParents(type: string, direction?: "DESC") {
  const plan = timedListRead(
    ["id", "burst"],
    { columns: ["burst"], includeRows: true },
    [...metadata, { name: "x", type_name: type, type_text: type }],
    2,
    { column: "x", rowId: "id", direction },
  );
  if (plan.isFailure()) throw plan.error;
  const x = type === "TIMESTAMP" ? "timestamp_millis(CAST(x AS BIGINT))" : `CAST(x AS ${type})`;
  const sql = `SELECT id, array(named_struct('t', t, 'v', id)) AS burst,
    named_struct('value', ${x}, 'rowId', id) AS ${READING_ORDER} FROM parent_values`;
  return warehouseTimedListsQuery({ sql, columns: [], distinct: false }, plan.value).sql;
}

function gaps(limit?: number) {
  const plan = timedListRead(
    ["burst"],
    { columns: ["burst"], includeRows: false },
    metadata,
    limit,
  );
  if (plan.isFailure()) throw plan.error;
  const sql = `SELECT array(
    named_struct('t', double('NaN'), 'v', 1D),
    named_struct('t', double('Infinity'), 'v', 2D),
    named_struct('t', double('-Infinity'), 'v', 3D),
    named_struct('t', 100D, 'v', CAST(NULL AS DOUBLE)),
    named_struct('t', 99D, 'v', 4D)) AS burst`;
  return warehouseTimedListsQuery({ sql, columns: [], distinct: false }, plan.value).sql;
}

function withoutX() {
  const plan = timedListRead(
    ["phi2", "trace"],
    { columns: ["trace"], includeRows: true },
    [{ name: "trace", type_name: "ARRAY", type_text: "ARRAY<STRUCT<t: DOUBLE, v: DOUBLE>>" }],
    5,
    { column: "id" },
  );
  if (plan.isFailure()) throw plan.error;
  const sql = `SELECT id * 10 AS phi2, array(named_struct('t', id, 'v', id)) AS trace,
    named_struct('value', id) AS ${READING_ORDER} FROM range(1,4)`;
  return warehouseTimedListsQuery({ sql, columns: [], distinct: false }, plan.value).sql;
}

describe("timed list queries", () => {
  it("uses a timestamp without a time zone to place parent rows in the window", () => {
    const plan = timedListRead(
      columns,
      lists,
      [...metadata, { name: "day", type_name: "TIMESTAMP_NTZ", type_text: "TIMESTAMP_NTZ" }],
      4,
      { column: "day" },
    );
    if (plan.isFailure()) throw plan.error;
    expect(warehouseTimedListsQuery(queryInput, plan.value).sql).toContain("unix_millis");
    expect(storeTimedListsQuery(queryInput, plan.value).sql).toContain("toUnixTimestamp64Milli");
  });

  it.each([
    ["the exact spelling first", "Day", ["TIMESTAMP", "BIGINT"], "temporal"],
    ["another spelling of one column", "DAY", ["TIMESTAMP"], "temporal"],
    ["no column when the spelling is ambiguous", "DAY", ["TIMESTAMP", "BIGINT"], undefined],
  ])("orders parent rows by %s", (_name, column, types, parentTime) => {
    const spelled = types.map((type_text, index) => ({
      name: index === 0 ? "Day" : "day",
      type_name: type_text,
      type_text,
    }));
    const plan = timedListRead(["burst", "Day"], burstWithRows, [...metadata, ...spelled], 4, {
      column,
    });
    if (plan.isFailure()) throw plan.error;
    expect(plan.value.parentTime).toBe(parentTime);
  });

  it.each([
    { selected: "other", includeRows: true, hidden: true },
    { selected: "Height", includeRows: true, hidden: false },
    { selected: "HEIGHT", includeRows: true, hidden: false },
    { selected: "other", includeRows: false, hidden: false },
  ])(
    "carries a private numeric X only for omitted parent keys: %j",
    ({ selected, includeRows, hidden }) => {
      const plan = timedListRead(
        ["burst", selected],
        { columns: ["burst"], includeRows },
        [...metadata, { name: "Height", type_name: "DOUBLE", type_text: "DOUBLE" }],
        3,
        { column: "height" },
      );
      if (plan.isFailure()) throw plan.error;
      for (const build of [storeTimedListsQuery, warehouseTimedListsQuery]) {
        const query = build(queryInput, plan.value);
        expect(query.sql.includes(READING_PARENT_X)).toBe(hidden);
        expect(build(queryInput, { ...plan.value, limit: undefined }).sql).not.toContain(
          READING_PARENT_X,
        );
      }
    },
  );

  it.each(["TIMESTAMP", "TIMESTAMP_NTZ", "DATE"])(
    "carries a private time only to put %s parents in descending order",
    (type_text) => {
      const hasKey = (direction?: "ASC" | "DESC", includeRows = true) => {
        const plan = timedListRead(
          ["burst", "day"],
          { columns: ["burst"], includeRows },
          [...metadata, { name: "day", type_name: type_text, type_text }],
          3,
          { column: "day", direction },
        );
        if (plan.isFailure()) throw plan.error;
        return [storeTimedListsQuery, warehouseTimedListsQuery].map((build) =>
          build(queryInput, plan.value).sql.includes(READING_PARENT_TIME),
        );
      };
      expect(hasKey("DESC")).toEqual([true, true]);
      expect(hasKey("ASC")).toEqual([false, false]);
      expect(hasKey()).toEqual([false, false]);
      expect(hasKey("DESC", false)).toEqual([false, false]);
    },
  );

  it("keeps filtering inside expansion and places the cap after a single expansion", () => {
    const query = warehouse(4);
    expect(query.sql).toContain("WHERE keep = true");
    expect(query.sql.match(/EXPLODE\(/g)).toHaveLength(1);
    expect(warehouse().sql).toContain("size(filter(");
    expect(query.sql.match(/LIMIT/g)).toHaveLength(1);
    expect(query.sql).toMatch(/LIMIT 4$/);
    expect(query.sql).not.toContain("OVER (");
    expect(warehouse().sql).not.toContain("LIMIT");
    expect(warehouse().sql).not.toContain("ORDER BY");
    expect(warehouse().sql).not.toMatch(/EXPLODE|__openjii_reading_(position|order)/);
    expect(query.sql).toContain(
      "`__openjii_reading_order`.rowId DESC, __openjii_reading_point.pos DESC",
    );
  });

  it("keeps the warehouse SQL executed by the Spark parity test current", () => {
    const fixture = {
      gaps: gaps(1),
      gapCount: gaps(),
      date: cappedParents("DATE"),
      ntz: cappedParents("TIMESTAMP_NTZ"),
      dateDesc: cappedParents("DATE", "DESC"),
      ntzDesc: cappedParents("TIMESTAMP_NTZ", "DESC"),
      parents: Object.fromEntries(
        ["TIMESTAMP", "BIGINT", "DOUBLE", "DECIMAL(20,2)", "STRING"].map((type) => [
          type,
          cappedParents(type),
        ]),
      ),
      withoutX: withoutX(),
      full: warehouse(10).sql,
      capped: warehouse(5).sql,
      tied: warehouse(2, { column: "id" }, true).sql,
      days: days(10),
      daysCapped: days(4),
      dateCapped: days(4, "DATE"),
      daysCount: days(),
      nan: warehouse(2, { column: "height", direction: "DESC" }, true).sql,
      contributor: warehouse(10, {
        column: "contributor.id",
        mode: { kind: "pseudonym", salt: "test" },
      }).sql,
      count: warehouse().sql,
      expected: [
        ["2", 42, 84, "burst", 1, 10],
        ["10", 43, 85, "burst", 1, 40],
        ["10", 43, 85, "burst", 1, 30],
        ["2", 42, 84, "burst", 2, 20],
        ["2", 42, 84, "leaf's", 50, 5],
        ["2", 42, 84, "", null, null],
        ["2", 44, 86, "", null, null],
        ["3", 45, 87, "", null, null],
        ["10", 43, 85, "", null, null],
      ],
    };
    const path = dataFixture("timed-list-queries.json");
    if (process.env.WRITE_TIMED_LIST_QUERIES === "1")
      writeFileSync(path, `${JSON.stringify(fixture, null, 2)}\n`);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(fixture);
  });

  it("projects numeric points and context for the store decoder, retaining field case", () => {
    const plan = timedListRead(columns, lists, metadata, 4);
    if (plan.isFailure()) throw plan.error;
    const query = storeTimedListsQuery(
      {
        sql: "SELECT * FROM filtered_rows",
        columns: columns.map((name) => ({ name, type: "STRING" })),
        distinct: false,
        experiment: "e",
      },
      plan.value,
    );
    expect(query.sql.match(/ARRAY JOIN/g)).toHaveLength(1);
    expect(query.sql.match(/arrayEnumerate/g)).toHaveLength(2);
    expect(query.sql).toContain("__openjii_reading_value DESC NULLS FIRST");
    expect(query.sql).toContain("Tuple(T Nullable(Float64), V Nullable(Float64))");
    const count = storeTimedListsQuery(queryInput, { ...plan.value, limit: undefined });
    expect(count.sql).not.toMatch(/ARRAY JOIN|ORDER BY|arrayEnumerate|v Nullable/i);
    expect(count.sql.match(/arrayCount/g)).toHaveLength(2);
    expect(query.experiment).toBe("e");
    expect(query.columns).toEqual([
      ...columns.slice(0, 3).map((name) => ({ name, type: "STRING" })),
      { name: READING_SERIES, type: "STRING" },
      { name: READING_TIME, type: "DOUBLE" },
      { name: READING_VALUE, type: "DOUBLE" },
    ]);
  });

  it("reverses numeric nulls and row ids along with the sort direction", () => {
    const ordering: QueryOrdering = { column: "height", mode: { kind: "number" }, rowId: "id" };
    const plan = timedListRead(columns, lists, metadata, 4, ordering);
    if (plan.isFailure()) throw plan.error;
    expect(new SqlQueryBuilder().from("filtered_rows").orderBy(ordering).build()).toContain(
      "ORDER BY `height` ASC NULLS LAST, `id` ASC",
    );
    expect(warehouseTimedListsQuery(queryInput, plan.value).sql).toContain(
      "`__openjii_reading_order`.value DESC NULLS FIRST, `__openjii_reading_order`.rowId DESC",
    );
    expect(storeTimedListsQuery(queryInput, plan.value).sql).toContain(
      "`__openjii_reading_order`.1 DESC NULLS FIRST, `__openjii_reading_order`.2 DESC",
    );
  });

  it("sorts unselected DOUBLE keys with NaN above finite values", () => {
    const result = timedListRead(
      columns,
      lists,
      [...metadata, { name: "height", type_name: "DOUBLE", type_text: "DOUBLE" }],
      3,
      { column: "height", direction: "DESC", rowId: "id" },
    );
    if (result.isFailure()) throw result.error;
    expect(storeTimedListsQuery(queryInput, result.value).sql).toContain("isNaN(");
  });

  it("counts empty lists without including regular rows for a list-only chart", () => {
    expect(warehouse(undefined, { column: "id" }, true).sql).not.toContain(" + 1");
  });

  it.each([READING_SERIES, READING_ORDER.toUpperCase(), READING_PARENT_X, READING_PARENT_TIME])(
    "rejects a column that would shadow the reading output or sort keys: %s",
    (name) => {
      const result = timedListRead([...columns, name], lists, metadata);
      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.message).toBe("Reading output names are reserved");
    },
  );

  it.each(["plain", "missing", "burst' OR true"])(
    "rejects an untyped or unselected list: %s",
    (column) => {
      const query = timedListRead(
        [...columns, "plain"],
        { columns: [column], includeRows: false },
        metadata,
      );
      expect(query.isFailure()).toBe(true);
    },
  );
});
