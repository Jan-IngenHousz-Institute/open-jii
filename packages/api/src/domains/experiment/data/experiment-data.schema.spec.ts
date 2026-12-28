import { describe, expect, it } from "vitest";

import { parseNumericExclusionToken } from "../../../transforms/numeric-filter-token.ts";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  MAX_CHART_FILTERS,
  MAX_DASHBOARD_FILTERS,
  MAX_READ_FILTERS,
  isBivariateAggregate,
  isWindowOnlyAggregation,
  zExperimentAggregationFunction,
  zExperimentAggregationItem,
  zExperimentDataAggregation,
  zExperimentDataChartFilters,
  zExperimentDataFilter,
  zExperimentDataFilterOperator,
  zExperimentDataFilterValue,
  zExperimentDataQuery,
  zExperimentDataReadBody,
  zExperimentDataReadFilter,
  zExperimentDataJoin,
  zExperimentDataResponse,
  zExperimentDataTable,
  zExperimentDataTableList,
  zExperimentDistinctValuesQuery,
  zExperimentDistinctValuesResponse,
  zExperimentGroupByItem,
  zExperimentTimeBucketUnit,
} from "./experiment-data.schema.ts";

describe("Data filter primitives & distinct values", () => {
  it.each([
    { last: 1, unit: "hours" },
    { last: 24, unit: "hours" },
    { last: 7, unit: "days" },
    { last: 30, unit: "days" },
    { last: 90, unit: "days" },
  ])("accepts the rolling window %j only with between", (value) => {
    expect(
      zExperimentDataFilter.parse({ column: "timestamp", operator: "between", value }).value,
    ).toEqual(value);
    for (const operator of zExperimentDataFilterOperator.options.filter((op) => op !== "between")) {
      expect(
        zExperimentDataFilter.safeParse({ column: "timestamp", operator, value }).success,
      ).toBe(false);
    }
    expect(
      zExperimentDataQuery.parse({
        tableName: "raw_data",
        filters: JSON.stringify([{ column: "timestamp", operator: "between", value }]),
      }).filters?.[0]?.value,
    ).toEqual(value);
  });

  it.each([
    { last: 0, unit: "hours" },
    { last: -1, unit: "days" },
    { last: 1.5, unit: "hours" },
    { last: 24, unit: "weeks" },
    { last: 100000000000, unit: "days" },
    { last: 24 },
    { last: "24", unit: "hours" },
    { last: 24, unit: "hours", extra: true },
  ])("rejects malformed rolling windows %j", (value) => {
    expect(zExperimentDataFilterValue.safeParse(value).success).toBe(false);
  });

  describe("zExperimentDataFilterOperator", () => {
    it("accepts every supported operator", () => {
      for (const op of [
        "equals",
        "not_equals",
        "greater_than",
        "less_than",
        "greater_than_or_equal",
        "less_than_or_equal",
        "between",
        "contains",
        "in",
        "not_in",
      ]) {
        expect(zExperimentDataFilterOperator.parse(op)).toBe(op);
      }
    });

    it("rejects an unknown operator", () => {
      expect(zExperimentDataFilterOperator.safeParse("starts_with").success).toBe(false);
    });
  });

  describe("zExperimentDataFilterValue", () => {
    it("accepts non-empty scalars", () => {
      expect(zExperimentDataFilterValue.parse("x")).toBe("x");
      expect(zExperimentDataFilterValue.parse(3)).toBe(3);
      expect(zExperimentDataFilterValue.parse(false)).toBe(false);
    });

    it("accepts a non-empty array of strings/numbers", () => {
      expect(zExperimentDataFilterValue.parse(["a", 2])).toEqual(["a", 2]);
    });

    it("rejects an empty string, empty array, and array with an empty string", () => {
      expect(zExperimentDataFilterValue.safeParse("").success).toBe(false);
      expect(zExperimentDataFilterValue.safeParse([]).success).toBe(false);
      expect(zExperimentDataFilterValue.safeParse([""]).success).toBe(false);
    });
  });

  describe("zExperimentDataFilter.superRefine", () => {
    const base = { column: "temp" };

    it("requires a non-empty column", () => {
      expect(
        zExperimentDataFilter.safeParse({ column: "", operator: "equals", value: "x" }).success,
      ).toBe(false);
    });

    it.each(["in", "not_in"])("'%s' requires a non-empty array", (operator) => {
      for (const value of ["x", [], [null]]) {
        expect(zExperimentDataFilter.safeParse({ ...base, operator, value }).success).toBe(false);
      }
      for (const value of [
        ["a", "b"],
        [1, 2],
      ]) {
        expect(zExperimentDataFilter.safeParse({ ...base, operator, value }).success).toBe(true);
      }
    });

    it("'between' requires a same-typed 2-tuple", () => {
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "between", value: 5 }).success,
      ).toBe(false);
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "between", value: [1] }).success,
      ).toBe(false);
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "between", value: [1, "2"] }).success,
      ).toBe(false);
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "between", value: [1, 9] }).success,
      ).toBe(true);
    });

    it("rejects array values for non-array operators", () => {
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "equals", value: ["a", "b"] }).success,
      ).toBe(false);
    });

    it("comparison operators require a number or ISO date string", () => {
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "greater_than", value: true }).success,
      ).toBe(false);
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "greater_than", value: 10 }).success,
      ).toBe(true);
      expect(
        zExperimentDataFilter.safeParse({
          ...base,
          operator: "less_than_or_equal",
          value: "2024-01-01",
        }).success,
      ).toBe(true);
      expect(
        zExperimentDataFilter.safeParse({
          ...base,
          operator: "greater_than",
          value: "not-a-date",
        }).success,
      ).toBe(false);
    });

    it("'contains' requires a string value", () => {
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "contains", value: 5 }).success,
      ).toBe(false);
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "contains", value: "lf" }).success,
      ).toBe(true);
    });

    it("accepts a plain equals filter", () => {
      expect(
        zExperimentDataFilter.safeParse({ ...base, operator: "equals", value: "active" }).success,
      ).toBe(true);
    });
  });

  describe("zExperimentDistinctValuesQuery", () => {
    it("accepts a minimal query and leaves limit optional", () => {
      const parsed = zExperimentDistinctValuesQuery.parse({
        tableName: "raw_data",
        column: "site",
      });
      expect(parsed.limit).toBeUndefined();
    });

    it("supports an optional nonnegative integer offset for fleet paging", () => {
      const base = { tableName: "raw_data", column: "device" };
      expect(zExperimentDistinctValuesQuery.parse({ ...base, offset: "1200" }).offset).toBe(1200);
      for (const offset of [-1, 1.5, "bad"]) {
        expect(zExperimentDistinctValuesQuery.safeParse({ ...base, offset }).success).toBe(false);
      }
    });

    it("coerces a numeric-string limit", () => {
      expect(
        zExperimentDistinctValuesQuery.parse({
          tableName: "raw_data",
          column: "site",
          limit: "50",
        }).limit,
      ).toBe(50);
    });

    it("rejects a missing column and an over-cap limit", () => {
      expect(
        zExperimentDistinctValuesQuery.safeParse({ tableName: "raw_data", column: "" }).success,
      ).toBe(false);
      expect(
        zExperimentDistinctValuesQuery.safeParse({
          tableName: "raw_data",
          column: "site",
          limit: DISTINCT_VALUES_MAX_LIMIT + 1,
        }).success,
      ).toBe(false);
    });
  });

  describe("zExperimentDistinctValuesResponse", () => {
    it("accepts string and number values with a truncated flag", () => {
      const parsed = zExperimentDistinctValuesResponse.parse({
        values: ["a", 1, "b"],
        truncated: true,
      });
      expect(parsed.values).toEqual(["a", 1, "b"]);
      expect(parsed.truncated).toBe(true);
    });

    it("rejects boolean values", () => {
      expect(
        zExperimentDistinctValuesResponse.safeParse({ values: [true], truncated: false }).success,
      ).toBe(false);
    });
  });
});

describe("aggregation primitives", () => {
  it("accepts a distinct column count in grouped queries and ungrouped summaries", () => {
    for (const groupBy of [undefined, [{ column: "recorded_at", timeBucket: "hour" }]]) {
      expect(
        zExperimentDataAggregation.parse({
          groupBy,
          functions: [{ column: "sensor_id", function: "count_distinct" }],
        }).functions?.[0].function,
      ).toBe("count_distinct");
    }
    expect(
      zExperimentAggregationItem.safeParse({ column: "*", function: "count_distinct" }).success,
    ).toBe(false);
  });

  it("zExperimentAggregationFunction accepts known functions and rejects others", () => {
    ["sum", "avg", "count", "count_distinct", "min", "max", "std", "var", "cumsum", "corr"].forEach(
      (f) => expect(zExperimentAggregationFunction.parse(f)).toBe(f),
    );
    expect(zExperimentAggregationFunction.safeParse("median").success).toBe(false);
  });

  it("isBivariateAggregate is true only for corr", () => {
    expect(isBivariateAggregate("corr")).toBe(true);
    expect(isBivariateAggregate("sum")).toBe(false);
    expect(isBivariateAggregate(42)).toBe(false);
  });

  it("zExperimentTimeBucketUnit accepts known units", () => {
    ["minute", "hour", "day", "week", "month", "quarter", "year"].forEach((u) =>
      expect(zExperimentTimeBucketUnit.parse(u)).toBe(u),
    );
    expect(zExperimentTimeBucketUnit.safeParse("second").success).toBe(false);
  });

  it("zExperimentGroupByItem requires a column and allows an optional time bucket", () => {
    expect(zExperimentGroupByItem.parse({ column: "ts", timeBucket: "day" })).toEqual({
      column: "ts",
      timeBucket: "day",
    });
    expect(zExperimentGroupByItem.safeParse({ column: "" }).success).toBe(false);
  });

  it("zExperimentAggregationItem enforces the bivariate second-column rule", () => {
    expect(zExperimentAggregationItem.safeParse({ column: "a", function: "corr" }).success).toBe(
      false,
    );
    expect(
      zExperimentAggregationItem.safeParse({ column: "a", function: "corr", secondColumn: "b" })
        .success,
    ).toBe(true);
    expect(
      zExperimentAggregationItem.safeParse({ column: "a", function: "sum", secondColumn: "b" })
        .success,
    ).toBe(false);
    expect(zExperimentAggregationItem.safeParse({ column: "*", function: "avg" }).success).toBe(
      false,
    );
    expect(zExperimentAggregationItem.safeParse({ column: "*", function: "count" }).success).toBe(
      true,
    );
  });

  it("zExperimentDataAggregation requires at least one groupBy or function", () => {
    expect(zExperimentDataAggregation.safeParse({}).success).toBe(false);
    expect(zExperimentDataAggregation.safeParse({ groupBy: [{ column: "site" }] }).success).toBe(
      true,
    );
    expect(
      zExperimentDataAggregation.safeParse({ functions: [{ column: "v", function: "sum" }] })
        .success,
    ).toBe(true);
  });
});

describe("data queries & tables", () => {
  it("zExperimentDataQuery defaults & coercion", () => {
    const d1 = zExperimentDataQuery.parse({ tableName: "test_table" });
    expect(d1.page).toBeUndefined();
    expect(d1.pageSize).toBeUndefined();
    expect(d1.orderBy).toBeUndefined();
    expect(d1.orderDirection).toBeUndefined();

    const d2 = zExperimentDataQuery.parse({ tableName: "test_table", page: "3", pageSize: "10" });
    expect(d2.page).toBe(3);
    expect(d2.pageSize).toBe(10);
    expect(d2.orderBy).toBeUndefined();
    expect(d2.orderDirection).toBeUndefined();

    const d3 = zExperimentDataQuery.parse({
      tableName: "test_table",
      orderBy: "timestamp",
      orderDirection: "DESC",
    });
    expect(d3.orderBy).toBe("timestamp");
    expect(d3.orderDirection).toBe("DESC");
  });

  it("preserves exact exclusion tokens supplied as JSON strings in a GET filter", () => {
    const params = new URLSearchParams();
    params.set("tableName", "raw_data");
    params.set(
      "filters",
      '[{"column":"id","operator":"not_in","value":[1.0000000000000001,"1.0000000000000001"]}]',
    );
    const query = zExperimentDataQuery.parse(
      Object.fromEntries(new URLSearchParams(params.toString())),
    );
    const value = query.filters?.[0]?.value;
    expect(value).toEqual([1, "1.0000000000000001"]);
    if (!Array.isArray(value)) throw new Error("Expected an exclusion list");
    expect(value.map((item) => parseNumericExclusionToken(item, "BIGINT").kind)).toEqual([
      "number",
      "precision",
    ]);
  });

  it("zExperimentDataQuery allows pageSize up to 1000, rejects above", () => {
    const d4 = zExperimentDataQuery.parse({ tableName: "test_table", pageSize: "1000" });
    expect(d4.pageSize).toBe(1000);

    expect(
      zExperimentDataQuery.safeParse({ tableName: "test_table", pageSize: "1001" }).success,
    ).toBe(false);
  });

  it("zExperimentDataTable valid", () => {
    const info = {
      name: "t1",
      catalog_name: "cat",
      schema_name: "sch",
      data: {
        columns: [{ name: "x", type_name: "text", type_text: "VARCHAR" }],
        rows: [{ x: "1" }],
        totalRows: 1,
        truncated: false,
      },
      page: 1,
      pageSize: 5,
      totalPages: 1,
      totalRows: 1,
    };
    expect(zExperimentDataTable.parse(info)).toEqual(info);
  });

  it("zExperimentDataTableList / Response valid", () => {
    const list = [
      {
        name: "t1",
        catalog_name: "cat",
        schema_name: "sch",
        page: 1,
        pageSize: 5,
        totalPages: 1,
        totalRows: 0,
      },
    ];
    expect(zExperimentDataTableList.parse(list)).toEqual(list);
    expect(zExperimentDataResponse.parse(list)).toEqual(list);
  });
});

describe("time matching query", () => {
  const join = {
    tableName: "weather",
    matchColumn: "station",
    primaryTimeColumn: "timestamp",
    secondaryTimeColumn: "measured_at",
    toleranceMinutes: 5,
  };
  it("uses the same validated join in data and column reads", () => {
    expect(
      zExperimentDataQuery.parse({ tableName: "leaf", join: JSON.stringify(join) }).join,
    ).toEqual(join);
    expect(zExperimentDataJoin.parse({ ...join, toleranceMinutes: 0 }).toleranceMinutes).toBe(0);
  });
  it.each([-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER])(
    "rejects invalid tolerance %s",
    (toleranceMinutes) => {
      expect(zExperimentDataJoin.safeParse({ ...join, toleranceMinutes }).success).toBe(false);
    },
  );
  it("rejects malformed JSON and incomplete time columns", () => {
    expect(zExperimentDataQuery.safeParse({ tableName: "leaf", join: "{" }).success).toBe(false);
    expect(zExperimentDataJoin.safeParse({ ...join, secondaryTimeColumn: "" }).success).toBe(false);
  });
});

describe("ordered aggregates", () => {
  const windows = ["previous", "change_from_previous", "row_number"] as const;
  const ordered = [...windows, "latest", "earliest"] as const;

  it.each([...windows, "cumsum"] as const)("treats ungrouped %s as a window-only read", (fn) => {
    expect(isWindowOnlyAggregation({ functions: [{ function: fn }] })).toBe(true);
  });

  it("keeps grouped, row-aggregating and empty reads out of the window-only path", () => {
    expect(isWindowOnlyAggregation(undefined)).toBe(false);
    expect(isWindowOnlyAggregation({ functions: [] })).toBe(false);
    expect(isWindowOnlyAggregation({ functions: [{ function: "latest" }] })).toBe(false);
    expect(
      isWindowOnlyAggregation({ functions: [{ function: "cumsum" }, { function: "avg" }] }),
    ).toBe(false);
    expect(isWindowOnlyAggregation({ groupBy: [{}], functions: [{ function: "cumsum" }] })).toBe(
      false,
    );
  });

  it.each(ordered)("requires ordering for %s in items and ad-hoc queries", (fn) => {
    const item = { column: "value", function: fn };
    expect(zExperimentAggregationItem.safeParse(item).success).toBe(false);
    expect(zExperimentAggregationItem.safeParse({ ...item, orderColumn: " " }).success).toBe(false);
    expect(
      zExperimentDataQuery.safeParse({
        tableName: "raw_data",
        aggregation: JSON.stringify({ functions: [item] }),
      }).success,
    ).toBe(false);
    expect(
      zExperimentAggregationItem.parse({ ...item, orderColumn: "timestamp" }).orderColumn,
    ).toBe("timestamp");
  });

  it.each(windows)("allows optional partitioning for %s, including cumsum siblings", (fn) => {
    const item = {
      column: "value",
      function: fn,
      orderColumn: "timestamp",
      partitionColumn: "sensor",
    };
    expect(
      zExperimentDataAggregation.safeParse({
        functions: [item, { column: "value", function: "cumsum" }],
      }).success,
    ).toBe(true);
    expect(
      zExperimentDataAggregation.safeParse({ groupBy: [{ column: "sensor" }], functions: [item] })
        .success,
    ).toBe(false);
    expect(
      zExperimentDataAggregation.safeParse({
        functions: [item, { column: "value", function: "avg" }],
      }).success,
    ).toBe(false);
  });

  it.each(["latest", "earliest"] as const)(
    "uses chart grouping for %s and refuses its own partition",
    (fn) => {
      const item = { column: "value", function: fn, orderColumn: "timestamp" };
      expect(
        zExperimentDataAggregation.safeParse({ groupBy: [{ column: "sensor" }], functions: [item] })
          .success,
      ).toBe(true);
      expect(
        zExperimentAggregationItem.safeParse({ ...item, partitionColumn: "sensor" }).success,
      ).toBe(false);
    },
  );

  it("normalizes optional window columns before validating aggregate settings", () => {
    expect(
      zExperimentAggregationItem.parse({
        column: "value",
        function: "avg",
        partitionColumn: "",
        orderColumn: "",
      }),
    ).toMatchObject({ partitionColumn: undefined, orderColumn: undefined });
    expect(
      zExperimentAggregationItem.parse({
        column: "value",
        function: "previous",
        partitionColumn: " sensor ",
        orderColumn: " timestamp ",
      }),
    ).toMatchObject({ partitionColumn: "sensor", orderColumn: "timestamp" });
    expect(
      zExperimentAggregationItem.safeParse({
        column: "value",
        function: "previous",
        orderColumn: "",
      }).success,
    ).toBe(false);
    expect(
      zExperimentAggregationItem.safeParse({
        column: "value",
        function: "previous",
        orderColumn: "timestamp",
        partitionColumn: " ",
      }).success,
    ).toBe(false);
  });

  it("allows row_number(*) and forbids stale window settings on ordinary aggregates", () => {
    expect(
      zExperimentAggregationItem.safeParse({
        column: "*",
        function: "row_number",
        orderColumn: "timestamp",
      }).success,
    ).toBe(true);
    for (const settings of [{ partitionColumn: "sensor" }, { orderColumn: "timestamp" }]) {
      expect(
        zExperimentAggregationItem.safeParse({ column: "value", function: "sum", ...settings })
          .success,
      ).toBe(false);
    }
  });
});

describe("aggregation query bounds", () => {
  const read = (aggregation: unknown) =>
    zExperimentDataQuery.safeParse({
      tableName: "raw_data",
      aggregation: JSON.stringify(aggregation),
    });
  it("allows 50 aggregates but refuses 51", () => {
    const item = { column: "value", function: "avg" };
    expect(read({ functions: Array.from({ length: 50 }, () => item) }).success).toBe(true);
    expect(read({ functions: Array.from({ length: 51 }, () => item) }).success).toBe(false);
  });

  it("allows repeated row-window specs but caps distinct sorts at 10", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      column: "value",
      function: "previous",
      orderColumn: `time_${i}`,
      partitionColumn: "station",
    }));
    expect(
      read({
        functions: [...items, ...items, ...items, ...items, ...items],
      }).success,
    ).toBe(true);
    const result = read({
      functions: [...items, { ...items[0], partitionColumn: "other_station" }],
    });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues[0]?.message).toContain(
        "10 different Per and Ordered by combinations",
      );
  });
});

describe("a read by POST", () => {
  // The read as a query string carries it: structured fields JSON-encoded, numbers as text.
  const asQuery = (read: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(read).map(([field, value]) => [
        field,
        typeof value === "string" ? value : JSON.stringify(value),
      ]),
    );

  const aggregation = {
    groupBy: [
      {
        column: "timestamp",
        widthBucket: { origin: 1788652800000, width: 3600000, scale: "time" },
      },
      { column: "device" },
    ],
    functions: [
      { column: "timestamp", function: "min", alias: "x_from" },
      { column: "phi2", function: "max", alias: "y0_high" },
      { column: "*", function: "count", alias: "rows" },
    ],
  };
  const join = {
    tableName: "raw_data",
    matchColumn: "device",
    primaryTimeColumn: "timestamp",
    secondaryTimeColumn: "timestamp",
    toleranceMinutes: 30,
  };

  it("takes the same fields as the GET's query", () => {
    expect(Object.keys(zExperimentDataReadBody.shape).sort()).toEqual(
      Object.keys(zExperimentDataQuery.shape).sort(),
    );
  });

  it.each([
    { name: "a page", read: { tableName: "raw_data", page: 2, pageSize: 50, orderBy: "id" } },
    {
      name: "a filtered projection",
      read: {
        tableName: "m1",
        columns: "id,v",
        orderDirection: "DESC",
        filters: [
          { column: "device", operator: "in", value: ["A", "B"] },
          { column: "timestamp", operator: "between", value: { last: 7, unit: "days" } },
        ],
        flagged: "exclude",
        limit: 500,
      },
    },
    {
      name: "a bucketed chart joined to a second table",
      read: { tableName: "m1", aggregation, join },
    },
    { name: "no table", read: { page: 1 } },
    { name: "page zero", read: { tableName: "raw_data", page: 0 } },
    { name: "a page size past 1,000", read: { tableName: "raw_data", pageSize: 1001 } },
    { name: "a limit past the cap", read: { tableName: "raw_data", limit: 100_001 } },
    {
      name: "a between with one bound",
      read: { tableName: "raw_data", filters: [{ column: "t", operator: "between", value: [1] }] },
    },
    { name: "an empty aggregation", read: { tableName: "raw_data", aggregation: {} } },
    {
      name: "51 aggregates",
      read: {
        tableName: "raw_data",
        aggregation: {
          functions: Array.from({ length: 51 }, () => ({ column: "v", function: "avg" })),
        },
      },
    },
    {
      name: "a negative tolerance",
      read: { tableName: "m1", join: { ...join, toleranceMinutes: -1 } },
    },
    { name: "an unknown flag filter", read: { tableName: "raw_data", flagged: "some" } },
  ])("decides $name as the GET's query does", ({ read }) => {
    const byQuery = zExperimentDataQuery.safeParse(asQuery(read));
    const byBody = zExperimentDataReadBody.safeParse(read);

    expect(byBody.success).toBe(byQuery.success);
    expect(byBody.data).toEqual(byQuery.data);
  });

  it("takes structured fields as JSON values and numbers as numbers", () => {
    const filters = [{ column: "device", operator: "equals", value: "A" }];

    expect(zExperimentDataReadBody.safeParse({ tableName: "raw_data", filters }).success).toBe(
      true,
    );
    expect(
      zExperimentDataReadBody.safeParse({ tableName: "raw_data", filters: JSON.stringify(filters) })
        .success,
    ).toBe(false);
    expect(zExperimentDataReadBody.safeParse({ tableName: "raw_data", page: "2" }).success).toBe(
      false,
    );
  });
});

describe("read filter bounds", () => {
  const listOf = (length: number) => ({
    column: "device",
    operator: "in",
    value: Array.from({ length }, (_, index) => `d${index}`),
  });
  const filtersOf = (length: number) =>
    Array.from({ length }, () => ({ column: "plot", operator: "equals", value: "A1" }));

  // Each read is tried by POST body and by GET query, which share the bound.
  const readsAccept = (filters: unknown[]) => {
    const byBody = zExperimentDataReadBody.safeParse({ tableName: "raw_data", filters }).success;
    const byQuery = zExperimentDataQuery.safeParse({
      tableName: "raw_data",
      filters: JSON.stringify(filters),
    }).success;
    expect(byQuery).toBe(byBody);
    return byBody;
  };

  it("takes an in list of one page of distinct values, and no more", () => {
    expect(readsAccept([listOf(DISTINCT_VALUES_MAX_LIMIT)])).toBe(true);
    expect(readsAccept([listOf(DISTINCT_VALUES_MAX_LIMIT + 1)])).toBe(false);
    expect(zExperimentDataReadFilter.safeParse(listOf(DISTINCT_VALUES_MAX_LIMIT + 1)).success).toBe(
      false,
    );
  });

  it(`takes ${MAX_READ_FILTERS} filters, and no more`, () => {
    expect(readsAccept(filtersOf(MAX_READ_FILTERS))).toBe(true);
    expect(readsAccept(filtersOf(MAX_READ_FILTERS + 1))).toBe(false);
  });

  it("still takes a longer list in a saved chart's filter, so the chart loads", () => {
    expect(zExperimentDataFilter.safeParse(listOf(DISTINCT_VALUES_MAX_LIMIT + 1)).success).toBe(
      true,
    );
  });

  it("leaves a chart's own filters room for every dashboard filter and a zoomed window", () => {
    expect(readsAccept(filtersOf(MAX_CHART_FILTERS + MAX_DASHBOARD_FILTERS + 1))).toBe(true);
    expect(zExperimentDataChartFilters.safeParse(filtersOf(MAX_CHART_FILTERS)).success).toBe(true);
    expect(zExperimentDataChartFilters.safeParse(filtersOf(MAX_CHART_FILTERS + 1)).success).toBe(
      false,
    );
    expect(
      zExperimentDataChartFilters.safeParse([listOf(DISTINCT_VALUES_MAX_LIMIT + 1)]).success,
    ).toBe(false);
  });
});

it.each([zExperimentDataQuery, zExperimentDataReadBody])(
  "documents the timed read and its limit",
  (schema) => {
    const description = schema.shape.timedLists.description;
    for (const term of [
      "__openjii_reading_series",
      "__openjii_reading_time",
      "__openjii_reading_value",
      "highest times",
      "newest",
      "finite time",
      "heuristic",
      "start of 2000 through the end of 9999 UTC",
      "Unix milliseconds",
      "text X (even when displayed as Date)",
      "before any reading",
      "400",
    ])
      expect(description).toContain(term);
  },
);
