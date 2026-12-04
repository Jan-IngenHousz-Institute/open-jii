import type { Result } from "../../../../utils/fp-utils";
import { SqlQueryBuilder, VariantQueryBuilder } from "./query-builder.base";
import { QueryBuilderService } from "./query-builder.service";
import type { QueryParams } from "./query-builder.types";

function unwrap<T>(r: Result<T>): T {
  if (r.isFailure()) throw new Error(`expected success, got: ${r.error.message}`);
  return r.value;
}

describe("QueryBuilderService", () => {
  let service: QueryBuilderService;

  beforeEach(() => {
    service = new QueryBuilderService();
  });

  it("should be defined", () => {
    expect(service).toBeDefined();
  });

  it("query() should return SqlQueryBuilder", () => {
    expect(service.query()).toBeInstanceOf(SqlQueryBuilder);
  });

  it("variantQuery() should return VariantQueryBuilder", () => {
    expect(service.variantQuery()).toBeInstanceOf(VariantQueryBuilder);
  });

  describe("buildQuery", () => {
    it("should build simple select query", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "users",
          columns: ["id", "name"],
          whereConditions: [["status", "active"]],
          limit: 5,
        }),
      );

      expect(sql).toBe("SELECT `id`, `name` FROM users WHERE `status` = 'active' LIMIT 5");
    });

    it("should build query with EXCEPT clause for non-variant queries", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "open_jii_dev.centrum.experiment_device_data",
          exceptColumns: ["experiment_id", "raw_data"],
          whereConditions: [["experiment_id", "d89a6dce-540c-4ac2-8b8c-516afc2bd525"]],
          ordering: { column: "processed_timestamp", direction: "DESC" },
          limit: 10,
          offset: 0,
        }),
      );

      expect(sql).toBe(
        "SELECT * EXCEPT (`experiment_id`, `raw_data`) FROM open_jii_dev.centrum.experiment_device_data WHERE `experiment_id` = 'd89a6dce-540c-4ac2-8b8c-516afc2bd525' ORDER BY `processed_timestamp` DESC LIMIT 10 OFFSET 0",
      );
    });

    it("drops EXCEPT when projecting explicit columns (Databricks rejects the combo)", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "my_table",
          columns: ["id", "name", "email"],
          exceptColumns: ["internal_id"],
          limit: 5,
        }),
      );

      // EXCEPT is silently dropped; the un-listed `internal_id` is
      // already excluded by virtue of not being projected.
      expect(sql).toBe("SELECT `id`, `name`, `email` FROM my_table LIMIT 5");
    });

    it("should build variant query when variants are present", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "events",
          variants: [{ columnName: "data", schema: "OBJECT<id:INT>" }],
        }),
      );

      expect(sql).toContain("try_variant_get(`data`, '$[\"id\"]', 'INT') AS `id`");
      expect(sql).not.toContain("from_json");
    });

    it("escapes quotes in variant field names inside the path literal", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "events",
          variants: [{ columnName: "data", schema: "OBJECT<`it's`: INT>" }],
        }),
      );

      expect(sql).toContain("try_variant_get(`data`, '$[\"it\\'s\"]', 'INT') AS `it's`");
    });

    it("should build variant query with exceptColumns", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "events",
          columns: ["id", "timestamp"],
          variants: [{ columnName: "payload", schema: "OBJECT<msg:STRING>" }],
          exceptColumns: ["raw_id", "internal_flag"],
        }),
      );

      // An explicit projection names its columns, so there is no star to exclude from.
      expect(sql).toBe("SELECT `id`, `timestamp`\nFROM events");
    });

    it("filters a flattened field by its extraction expression", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "events",
          variants: [
            { columnName: "custom_metadata", schema: "OBJECT<`Leaf Temperature`:DOUBLE>" },
          ],
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [{ column: "Leaf Temperature", operator: "greater_than", value: 20 }],
        }),
      );

      expect(sql).toContain(
        "WHERE `experiment_id` = 'exp-1' AND " +
          "try_variant_get(`custom_metadata`, '$[\"Leaf Temperature\"]', 'DOUBLE') > 20",
      );
    });

    it("variant + flattened-field filter + aggregation: filter runs inside the aggregation wrapper", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "events",
          variants: [
            {
              columnName: "custom_metadata",
              schema: "OBJECT<`Leaf Temperature`:DOUBLE,`Ambient Temperature`:DOUBLE>",
            },
          ],
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [{ column: "Leaf Temperature", operator: "greater_than", value: 50 }],
          aggregation: {
            groupBy: [{ column: "timestamp", timeBucket: "minute" }],
            functions: [{ column: "Ambient Temperature", function: "avg" }],
          },
        }),
      );

      // Inner: both conditions in the one WHERE, before the aggregation.
      expect(sql).toContain(
        "WHERE `experiment_id` = 'exp-1' AND " +
          "try_variant_get(`custom_metadata`, '$[\"Leaf Temperature\"]', 'DOUBLE') > 50",
      );
      // Aggregation wrapper: timestamp_minute alias + AVG(Ambient Temperature).
      expect(sql).toContain("date_trunc('MINUTE', `timestamp`) AS `timestamp_minute`");
      expect(sql).toContain("AVG(`Ambient Temperature`)");
      expect(sql).toContain("GROUP BY date_trunc('MINUTE', `timestamp`)");
    });

    it("puts base-column and flattened-field filters in the same WHERE", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "events",
          variants: [
            {
              columnName: "custom_metadata",
              schema: "OBJECT<`Leaf Temperature`:DOUBLE>",
            },
          ],
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [
            { column: "device_name", operator: "equals", value: "D1" },
            { column: "Leaf Temperature", operator: "greater_than", value: 20 },
          ],
        }),
      );

      expect(sql).toContain(
        "WHERE `experiment_id` = 'exp-1' AND `device_name` = 'D1' AND " +
          "try_variant_get(`custom_metadata`, '$[\"Leaf Temperature\"]', 'DOUBLE') > 20",
      );
      expect(sql.match(/WHERE/g)).toHaveLength(1);
    });
  });

  describe("filters and aggregation", () => {
    it("merges user filters into the inner WHERE (no wrapping)", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "catalog.centrum.raw_data",
          columns: ["timestamp", "temperature"],
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [{ column: "temperature", operator: "greater_than", value: 20 }],
          ordering: { column: "timestamp", direction: "ASC" },
        }),
      );

      // Filters live alongside experiment_id in a single SELECT (no
      // outer wrapping), so a filter can reference any base column even
      // when `columns` projects only a subset.
      expect(sql).toBe(
        "SELECT `timestamp`, `temperature` FROM catalog.centrum.raw_data " +
          "WHERE `experiment_id` = 'exp-1' AND `temperature` > 20 " +
          "ORDER BY `timestamp` ASC",
      );
    });

    it("filters can reference columns not in the projection", () => {
      // Regression: previously the outer-wrapper path would generate
      // `SELECT * FROM (SELECT \`temperature\` FROM ...) WHERE \`other\` > 0`,
      // failing because `other` isn't in the inner projection.
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          columns: ["temperature"],
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [{ column: "other", operator: "greater_than", value: 0 }],
        }),
      );

      expect(sql).toBe(
        "SELECT `temperature` FROM t WHERE `experiment_id` = 'exp-1' AND `other` > 0",
      );
    });

    it("compiles aggregation with time-bucket group-by", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "catalog.centrum.raw_data",
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            groupBy: [{ column: "timestamp", timeBucket: "hour" }],
            functions: [{ column: "temperature", function: "avg" }],
          },
          ordering: { column: "timestamp_hour" },
        }),
      );

      expect(sql).toContain(
        "SELECT date_trunc('HOUR', `timestamp`) AS `timestamp_hour`, AVG(`temperature`) AS `temperature_avg`",
      );
      expect(sql).toContain("GROUP BY date_trunc('HOUR', `timestamp`)");
      expect(sql).toContain("ORDER BY `timestamp_hour` ASC");
    });

    it("orders an anonymized aggregation by the contributor's pseudonym, outside the grouping", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "catalog.centrum.raw_data",
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            groupBy: [{ column: "contributor" }],
            functions: [{ column: "temperature", function: "avg" }],
          },
          ordering: { column: "contributor.id", mode: { kind: "pseudonym", salt: "exp-1" } },
        }),
      );

      expect(sql).toMatch(
        /GROUP BY `contributor` ORDER BY concat\('Contributor-', upper\(substr\(sha2\(concat\('exp-1:', `contributor`\.`id`\), 256\), 1, 6\)\)\) ASC/,
      );
    });

    it("compiles cumsum as a windowed SUM over the first groupBy expression", () => {
      // The dashboard combo-chart shape: weekly counts as bars + a
      // cumulative line on the same X axis. Cumsum's OVER (ORDER BY ...)
      // follows the time-bucket so the running total advances across
      // weeks in chronological order.
      const sql = unwrap(
        service.buildQuery({
          table: "catalog.centrum.raw_data",
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            groupBy: [{ column: "timestamp", timeBucket: "week" }],
            functions: [
              { column: "*", function: "count" },
              { column: "*", function: "cumsum", alias: "cum_count" },
            ],
          },
        }),
      );

      // Both aggregates project at the same level; the cumsum wraps the
      // group-level COUNT(*) in a window function ordered by the
      // bucketed timestamp.
      // `count_count` is the auto-derived alias for `{column: "*", function: "count"}`
      // (`${aliasBase}_${function}` with aliasBase="count" for the wildcard column).
      expect(sql).toContain("COUNT(*) AS `count_count`");
      expect(sql).toContain(
        "SUM(COUNT(*)) OVER (ORDER BY date_trunc('WEEK', `timestamp`)) AS `cum_count`",
      );
      expect(sql).toContain("GROUP BY date_trunc('WEEK', `timestamp`)");
    });

    it("compiles cumsum on a numeric column as SUM(SUM(col)) OVER (ORDER BY <groupBy>)", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            groupBy: [{ column: "day" }],
            functions: [{ column: "amount", function: "cumsum" }],
          },
        }),
      );

      expect(sql).toContain("SUM(SUM(`amount`)) OVER (ORDER BY `day`) AS `amount_cumsum`");
      expect(sql).toContain("GROUP BY `day`");
    });

    it("falls back to opts.orderBy for cumsum's window when no groupBy is set", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            // groupBy: omitted entirely; cumsum then operates on raw rows
            functions: [{ column: "amount", function: "cumsum" }],
          },
          ordering: { column: "timestamp" },
        }),
      );

      // No grouping → inner SUM is dropped, cumsum operates row-by-row.
      expect(sql).toContain("SUM(`amount`) OVER (ORDER BY `timestamp`) AS `amount_cumsum`");
    });

    it("uses SELECT *, <window> when only window functions and no groupBy are active", () => {
      // The window-only path: a chart with one Series at "None" (raw
      // values) plus a Series with cumsum. The SQL has to project the
      // raw inner rows so the un-aggregated series's column is still
      // available for the renderer to read.
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            functions: [{ column: "amount", function: "cumsum" }],
          },
          ordering: { column: "timestamp" },
        }),
      );

      expect(sql).toMatch(
        /^SELECT \*, SUM\(`amount`\) OVER \(ORDER BY `timestamp`\) AS `amount_cumsum`/,
      );
      expect(sql).not.toContain("GROUP BY");
    });

    it("returns only the named columns from a row window, while the window reads the whole row", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          columns: ["timestamp", "device_id"],
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            functions: [
              {
                column: "uptime",
                function: "change_from_previous",
                partitionColumn: "device_id",
                orderColumn: "timestamp",
                tieBreaker: "id",
              },
            ],
          },
          ordering: { column: "timestamp" },
        }),
      );

      expect(sql).toMatch(/^SELECT `timestamp`, `device_id`, CASE WHEN /);
      expect(sql).toContain("LAG(`uptime`) OVER (PARTITION BY `device_id`");
      expect(sql).toContain(
        "FROM (SELECT * FROM t WHERE `experiment_id` = 'exp-1') ORDER BY `timestamp` ASC",
      );
    });

    it("keeps a flattened payload whole under a row window that names only some fields", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          columns: ["timestamp", "Battery"],
          variants: [
            { columnName: "macro_output", schema: "OBJECT<Battery: DOUBLE, Uptime: BIGINT>" },
          ],
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            functions: [{ column: "Uptime", function: "previous", orderColumn: "timestamp" }],
          },
        }),
      );

      expect(sql).toMatch(/^SELECT `timestamp`, `Battery`, CASE WHEN .* LAG\(`Uptime`\)/);
      expect(sql.indexOf("AS `Uptime`")).toBeGreaterThan(sql.indexOf(" FROM ("));
    });

    it("names a flattened field with a dot in its key as one column under a row window", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          columns: ["timestamp", "sensor.value", "device.serial_number"],
          variants: [
            {
              columnName: "macro_output",
              schema: "OBJECT<`sensor.value`: DOUBLE, Uptime: BIGINT>",
            },
          ],
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            functions: [{ column: "Uptime", function: "previous", orderColumn: "timestamp" }],
          },
        }),
      );

      expect(sql).toMatch(/^SELECT `timestamp`, `sensor\.value`, `device`\.`serial_number`, CASE /);
      expect(sql).toContain("AS `sensor.value`");
    });

    it("emits explicit projections (no SELECT *) when row aggregates are also active", () => {
      // Mixing a row aggregate with a window forces GROUP BY, and the
      // SELECT must list only groupBy columns plus aggregate expressions.
      // SELECT * here would be invalid under GROUP BY semantics.
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            groupBy: [{ column: "device_id" }],
            functions: [
              { column: "total", function: "avg" },
              { column: "total", function: "cumsum" },
            ],
          },
        }),
      );

      expect(sql).not.toMatch(/^SELECT \*,/);
      expect(sql).toContain("AVG(`total`) AS `total_avg`");
      expect(sql).toContain("SUM(SUM(`total`)) OVER (ORDER BY `device_id`) AS `total_cumsum`");
      expect(sql).toContain("GROUP BY `device_id`");
    });

    it("rejects cumsum without any ordering signal as a typed input error", () => {
      // Maps to a 400 via `INVALID_QUERY_INPUT`; surfacing as a 500 was the
      // original production failure mode.
      const result = service.buildQuery({
        table: "t",
        whereConditions: [["experiment_id", "exp-1"]],
        aggregation: {
          functions: [{ column: "amount", function: "cumsum" }],
        },
      });
      expect(result.isFailure()).toBe(true);
      if (result.isFailure()) {
        expect(result.error.message).toMatch(/Cumulative sum/);
        expect(result.error.code).toBe("INVALID_QUERY_INPUT");
      }
    });

    it("aggregation: filters apply pre-aggregation in the inner WHERE", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "catalog.centrum.raw_data",
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [{ column: "temperature", operator: "greater_than", value: 0 }],
          aggregation: {
            groupBy: [{ column: "timestamp", timeBucket: "hour" }],
            functions: [{ column: "temperature", function: "avg" }],
          },
        }),
      );

      // Inner WHERE carries both experiment_id and the user filter.
      expect(sql).toContain("WHERE `experiment_id` = 'exp-1' AND `temperature` > 0");
      // Outer wraps with aggregation only.
      expect(sql).toMatch(/^SELECT date_trunc\('HOUR', `timestamp`\) AS `timestamp_hour`/);
      expect(sql).toContain("GROUP BY date_trunc('HOUR', `timestamp`)");
    });

    it("emits SQL BETWEEN for numeric and temporal range filters", () => {
      const numericSql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [{ column: "temperature", operator: "between", value: [10, 30] }],
        }),
      );
      expect(numericSql).toContain("`temperature` BETWEEN 10 AND 30");

      const temporalSql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [
            {
              column: "timestamp",
              operator: "between",
              value: ["2024-01-01T00:00:00.000Z", "2024-12-31T23:59:00.000Z"],
            },
          ],
        }),
      );
      expect(temporalSql).toContain(
        "`timestamp` BETWEEN '2024-01-01T00:00:00.000Z' AND '2024-12-31T23:59:00.000Z'",
      );
    });

    it("combines filter operators with mandatory conditions", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [
            { column: "a", operator: "equals", value: 1 },
            { column: "b", operator: "not_equals", value: "x" },
            { column: "c", operator: "greater_than_or_equal", value: 5 },
            { column: "d", operator: "less_than_or_equal", value: 10 },
            { column: "e", operator: "contains", value: "foo" },
            { column: "f", operator: "in", value: ["a", "b"] },
            {
              column: "plot",
              columnType: "STRING",
              operator: "not_in",
              value: ["Recovery", "O'Brien"],
            },
          ],
        }),
      );

      expect(sql).toContain("`a` = 1");
      expect(sql).toContain("`b` <> 'x'");
      expect(sql).toContain("`c` >= 5");
      expect(sql).toContain("`d` <= 10");
      expect(sql).toContain("`e` LIKE '%foo%'");
      expect(sql).toContain("`f` IN ('a', 'b')");
      expect(sql).toContain(
        "AND (CAST(`plot` AS STRING) NOT IN ('Recovery', 'O\\'Brien') OR CAST(`plot` AS STRING) IS NULL)",
      );
    });

    it("escapes single quotes in filter values", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          filters: [{ column: "name", operator: "equals", value: "O'Brien" }],
        }),
      );

      expect(sql).toContain("`name` = 'O\\'Brien'");
    });

    it("supports COUNT(*) via column='*'", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          whereConditions: [["experiment_id", "exp-1"]],
          aggregation: {
            functions: [{ column: "*", function: "count", alias: "row_count" }],
          },
        }),
      );

      expect(sql).toContain("COUNT(*) AS `row_count`");
    });

    it("does not wrap when no filters or aggregation are supplied", () => {
      const sql = unwrap(
        service.buildQuery({
          table: "t",
          columns: ["id"],
          whereConditions: [["experiment_id", "exp-1"]],
          limit: 10,
        }),
      );

      expect(sql).toBe("SELECT `id` FROM t WHERE `experiment_id` = 'exp-1' LIMIT 10");
    });
  });

  describe("buildCountQuery", () => {
    it("should build count query", () => {
      const sql = service.buildCountQuery({
        table: "logs",
        whereClause: "level = 'ERROR'",
      });
      expect(sql).toBe("SELECT COUNT(*) FROM logs WHERE level = 'ERROR'");
    });
  });
});

describe("numeric string ordering", () => {
  const service = new QueryBuilderService();
  const params = {
    table: "measurements",
    variants: [{ columnName: "questions_data", schema: "OBJECT<answer: STRING>" }],
    reservedColumns: ["id"],
    ordering: { column: "answer", rowId: "id", mode: { kind: "numericString" } },
  } satisfies QueryParams;
  const extraction = `try_variant_get(\`questions_data\`, '$["answer"]', 'STRING')`;
  const keys = ["group", "decimal", "value", "row"].map((key) => `\`__numeric_order_${key}\``);

  function parts(sql: string) {
    const match = /^(SELECT \* EXCEPT \(.*\))\nFROM \(\n([\s\S]*)\n\)\n(ORDER BY[\s\S]*)$/.exec(
      sql,
    );
    if (!match) throw new Error(`expected sort keys computed below the sort, got: ${sql}`);
    const [, outer, inner, order] = match;
    return { outer, inner, order };
  }

  it.each(["ASC", "DESC"] as const)(
    "sorts by keys computed once per row, keeping value groups fixed %s",
    (direction) => {
      const sql = unwrap(
        service.buildQuery({
          ...params,
          ordering: { ...params.ordering, direction },
          limit: 3,
          offset: 3,
        }),
      );
      const { outer, inner, order } = parts(sql);
      expect(outer).toBe(`SELECT * EXCEPT (${keys.join(", ")})`);
      expect(inner).toContain(`THEN 2 ELSE 1 END AS ${keys[0]}`);
      expect(inner).toContain(`AS DECIMAL(38, 18)) END AS ${keys[1]}`);
      expect(inner).toContain(`${extraction} AS ${keys[2]}`);
      expect(inner).toContain(`\`id\` AS ${keys[3]}`);
      expect(inner).not.toMatch(/LIMIT|OFFSET|ORDER BY/);
      expect(order).toBe(
        `ORDER BY ${keys[0]} ASC, (${keys[1]}) ${direction}, ${keys[2]} ${direction} NULLS LAST, ${keys[3]} ASC\nLIMIT 3\nOFFSET 3`,
      );
      expect(sql).not.toMatch(/\b(?:DOUBLE|FLOAT)\b/);
    },
  );

  it.each([
    ["the star projection", {}],
    ["a projection with the field", { columns: ["id", "answer"] }],
    ["an id-only read", { columns: ["id"] }],
    ["a distinct id-only read", { columns: ["id"], distinct: true }],
  ])("keeps %s and its filters unchanged inside", (_name, read) => {
    const filters = [{ column: "answer", operator: "equals" as const, value: "001" }];
    const unordered = unwrap(
      service.buildQuery({ ...params, ...read, filters, ordering: undefined }),
    );
    const [select, ...rest] = unordered.split("\n");
    const { inner } = parts(unwrap(service.buildQuery({ ...params, ...read, filters })));
    const [innerSelect, ...innerRest] = inner.split("\n");
    expect(innerSelect.startsWith(`${select}, CASE WHEN`)).toBe(true);
    expect(innerRest).toEqual(rest);
  });

  it("reads an unprojected field's keys from its extraction", () => {
    const { inner } = parts(unwrap(service.buildQuery({ ...params, columns: ["id"] })));
    expect(inner).toMatch(/^SELECT `id`, CASE WHEN/);
    expect(inner).not.toContain("`answer`");
    expect(inner).toContain(`${extraction} AS ${keys[2]}`);
  });

  it.each(["ASC", "DESC"] as const)(
    "deduplicates only the projected answer before numeric sorting %s",
    (direction) => {
      const sql = unwrap(
        service.buildQuery({
          ...params,
          columns: ["answer"],
          distinct: true,
          ordering: { ...params.ordering, direction },
          limit: 101,
        }),
      );
      const [select, from, order, limit] = sql.split("\n");
      expect(select).toBe(`SELECT DISTINCT ${extraction} AS \`answer\``);
      expect(from).toBe("FROM measurements");
      expect(order).toMatch(/^ORDER BY CASE WHEN/);
      expect(order).toContain(`AS DECIMAL(38, 18)) END) ${direction}`);
      expect(order).toContain(`\`answer\` ${direction} NULLS LAST`);
      expect(limit).toBe("LIMIT 101");
      expect(sql).not.toContain("__numeric_order");
      expect(sql).not.toContain("`id`");
    },
  );

  it.each([
    ["a question field", { schema: "OBJECT<answer: STRING, __NUMERIC_ORDER_GROUP: STRING>" }, {}],
    ["a base column", {}, { reservedColumns: ["id", "__Numeric_Order_Row"] }],
    ["a column the read hides", {}, { exceptColumns: ["__numeric_order_decimal"] }],
    [
      "an unprojected column",
      {},
      { reservedColumns: ["id", "__numeric_order_value"], columns: ["id"] },
    ],
  ])("renames every sort key when one would clash with %s", (_name, variant, read) => {
    const sql = unwrap(
      service.buildQuery({
        ...params,
        variants: [{ ...params.variants[0], ...variant }],
        ...read,
      }),
    );
    const { outer } = parts(sql);
    expect(outer).toBe(
      `SELECT * EXCEPT (${keys.map((key) => key.replace(/`$/, "_1`")).join(", ")})`,
    );
  });

  it("skips every suffix a name already holds", () => {
    const sql = unwrap(
      service.buildQuery({
        ...params,
        variants: [
          {
            columnName: "questions_data",
            schema: "OBJECT<answer: STRING, __NUMERIC_ORDER_GROUP: STRING>",
          },
        ],
        reservedColumns: ["id", "__numeric_order_value_1"],
      }),
    );
    expect(parts(sql).outer).toBe(
      `SELECT * EXCEPT (${keys.map((key) => key.replace(/`$/, "_2`")).join(", ")})`,
    );
  });

  it("leaves other orderings in one statement", () => {
    const sql = unwrap(service.buildQuery({ ...params, ordering: { column: "answer" } }));
    expect(sql).not.toContain("__numeric_order");
    expect(sql).toMatch(/\nORDER BY `answer` ASC$/);
  });

  it("excludes numeric classification from aggregation ordering", () => {
    const aggregation = {
      groupBy: [{ column: "answer" }],
      functions: [{ column: "id", function: "count" as const, alias: "n" }],
    };
    const withMode = unwrap(service.buildQuery({ ...params, aggregation }));
    const withoutMode = unwrap(
      service.buildQuery({ ...params, ordering: { column: "answer" }, aggregation }),
    );
    expect(withMode).toBe(withoutMode);
    expect(withMode).not.toContain("DECIMAL(38, 18)");
    expect(withMode).not.toContain("__numeric_order");
  });
});

describe("as-of joins", () => {
  const service = new QueryBuilderService();
  const join = {
    secondary: {
      table: "weather",
      whereConditions: [
        ["experiment_id", "e1"],
        ["upload_table_id", "weather-id"],
      ] as [string, string][],
    },
    primaryColumns: ["id", "station", "timestamp", "temperature"],
    secondaryColumns: [{ name: "temperature", alias: "second__temperature" }],
    matchColumn: "station",
    primaryTimeColumn: "timestamp",
    secondaryTimeColumn: "timestamp",
    primaryTimeType: "TIMESTAMP",
    secondaryTimeType: "TIMESTAMP",
    toleranceMinutes: 5,
  };
  it("carries the latest row before secondary filtering, grouping and limiting", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        whereConditions: [["experiment_id", "e1"]],
        join,
        filters: [
          { column: "station", operator: "equals", value: "A" },
          { column: "second__temperature", operator: "greater_than", value: 20 },
        ],
        aggregation: {
          functions: [{ column: "second__temperature", function: "avg", alias: "air" }],
        },
        limit: 10,
      }),
    );
    expect(sql).toContain(
      "FROM (SELECT * FROM leaf WHERE `experiment_id` = 'e1' AND `station` = 'A') p",
    );
    expect(sql).toContain("ORDER BY `__asof_time`, `__asof_kind`, `__asof_tie` DESC NULLS LAST");
    expect(sql).toContain(
      "FROM (SELECT * FROM weather WHERE `experiment_id` = 'e1' AND `upload_table_id` = 'weather-id') s",
    );
    expect(sql).toContain("LAST_VALUE(`__asof_secondary`, true)");
    expect(sql).toContain("PARTITION BY `__asof_key`");
    expect(sql).toContain("ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW");
    expect(sql).toContain("`__asof_latest`.at >= `__asof_time` - INTERVAL '5' MINUTE");
    expect(sql).toContain("UNION ALL");
    expect(sql).not.toContain(" JOIN ");
    expect(sql).not.toContain("ROW_NUMBER");
    expect(sql).toContain("WHERE s.`station` IS NOT NULL AND s.`timestamp` IS NOT NULL");
    expect(sql.indexOf("WHERE `second__temperature` > 20")).toBeGreaterThan(
      sql.indexOf("WHERE `__asof_kind` = 1"),
    );
    expect(sql).toContain("AVG(`second__temperature`) AS `air`");
    expect(sql).toMatch(/LIMIT 10$/);
  });

  it("types a decimal exclusion after matching the secondary row", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        columns: ["id"],
        join,
        filters: [
          {
            column: "second__temperature",
            columnType: "DECIMAL(38,35)",
            operator: "not_in",
            value: [1],
          },
        ],
      }),
    );
    expect(sql).toMatch(/WHERE `__asof_kind` = 1/);
    expect(
      sql.endsWith(
        "WHERE (`second__temperature` NOT IN (CAST('1' AS DECIMAL(38,35))) OR `second__temperature` IS NULL)",
      ),
    ).toBe(true);
  });

  it("keeps literal dotted names ahead of struct paths in projection, primary filters and order", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        columns: ["Plant.ID", "second__Air_Temp"],
        filters: [
          { column: "Plant.ID", operator: "equals", value: "x" },
          { column: "second__Air_Temp", operator: "greater_than", value: 19 },
        ],
        ordering: { column: "Plant.ID" },
        join: {
          ...join,
          primaryColumns: [...join.primaryColumns, "Plant.ID", "Plant"],
          secondaryColumns: [{ name: "Air.Temp", alias: "second__Air_Temp" }],
        },
      }),
    );
    expect(sql).toMatch(/^SELECT `Plant.ID`, `second__Air_Temp` FROM/);
    expect(sql).toContain("FROM leaf WHERE `Plant.ID` = 'x'");
    expect(sql).toContain("'Air.Temp', s.`Air.Temp`");
    expect(sql).toContain("`__asof_latest`.data.`Air.Temp` END AS `second__Air_Temp`");
    expect(sql).toMatch(/WHERE `second__Air_Temp` > 19 ORDER BY `Plant.ID` ASC$/);
    expect(sql).not.toContain("`Plant`.`ID`");
  });

  it("quotes dotted grouped columns and aggregate aliases as whole output names", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        join: { ...join, primaryColumns: [...join.primaryColumns, "Plant.ID"] },
        aggregation: {
          groupBy: [{ column: "Plant.ID" }],
          functions: [{ column: "second__temperature", function: "avg", alias: "Air.mean" }],
        },
        ordering: { column: "Air.mean" },
      }),
    );
    expect(sql).toMatch(
      /^SELECT `Plant.ID` AS `Plant.ID`, AVG\(`second__temperature`\) AS `Air.mean`/,
    );
    expect(sql).toMatch(/GROUP BY `Plant.ID` ORDER BY `Air.mean` ASC$/);
  });

  it("orders numeric question answers after matching and before pagination", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        join: { ...join, primaryColumns: [...join.primaryColumns, "answer"] },
        columns: ["id", "answer", "second__temperature"],
        ordering: {
          column: "answer",
          direction: "DESC",
          rowId: "id",
          mode: { kind: "numericString" },
        },
        limit: 5,
        offset: 5,
      }),
    );
    const outerOrder = sql.slice(sql.indexOf(") joined_data ORDER BY"));
    expect(outerOrder).toContain("AS DECIMAL(38, 18)) END) DESC");
    expect(outerOrder).toContain("`answer` DESC NULLS LAST, `id` ASC");
    expect(outerOrder).toMatch(/LIMIT 5 OFFSET 5$/);
    expect(sql.slice(0, sql.indexOf(") joined_data ORDER BY"))).not.toContain("LIMIT");
  });

  it("carries only secondary fields used by projection, filters, sort or aggregation", () => {
    const names = [
      "projected",
      "filtered",
      "sorted",
      "grouped",
      "aggregated",
      "correlated",
      "array",
      "big_blob",
    ];
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        columns: ["id", "second__projected"],
        filters: [{ column: "second__filtered.id", operator: "equals", value: "person" }],
        ordering: { column: "second__sorted" },
        aggregation: {
          groupBy: [{ column: "second__grouped" }],
          functions: [
            { column: "second__aggregated", function: "avg" },
            { column: "temperature", secondColumn: "second__correlated", function: "corr" },
          ],
          explode: { column: "second__array", alias: "element" },
        },
        join: {
          ...join,
          secondaryColumns: names.map((name) => ({ name, alias: `second__${name}` })),
        },
      }),
    );
    for (const name of names.slice(0, -1)) expect(sql).toContain(`s.\`${name}\``);
    expect(sql).not.toContain("s.`big_blob`");
  });

  it("prunes unneeded secondary fields for row aggregates without a projection", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        aggregation: { functions: [{ column: "second__temperature", function: "avg" }] },
        join: {
          ...join,
          secondaryColumns: [
            ...join.secondaryColumns,
            { name: "big_blob", alias: "second__big_blob" },
          ],
        },
      }),
    );
    expect(sql).toContain("s.`temperature`");
    expect(sql).not.toContain("s.`big_blob`");
  });

  it.each([undefined, []])(
    "retains all secondary values when selecting all columns (%s)",
    (columns) => {
      const sql = unwrap(service.buildQuery({ table: "leaf", columns, join }));
      expect(sql).toContain("s.`temperature`");
    },
  );

  it("does not carry secondary payload for a primary-only projection", () => {
    const sql = unwrap(service.buildQuery({ table: "leaf", columns: ["id"], join }));
    expect(sql).not.toContain("s.`temperature`");
  });

  it("keeps internal names separate from user columns and quotes struct field names", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        join: {
          ...join,
          primaryColumns: [...join.primaryColumns, "__asof_time", "it's`a field"],
          secondaryColumns: [{ name: "it's`a field", alias: "__asof_latest" }],
        },
      }),
    );
    expect(sql).toContain("p.`timestamp` AS `__asof_time_`");
    expect(sql).toContain("AS `__asof_latest_`");
    expect(sql).toContain("`__asof_primary`.`it's``a field` AS `it's``a field`");
    expect(sql).toContain("`__asof_latest_`.data.`it's``a field` END AS `__asof_latest`");
  });

  it("interprets date and timezone-free timestamps explicitly as UTC", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "leaf",
        join: {
          ...join,
          primaryTimeType: "DATE",
          secondaryTimeType: "TIMESTAMP_NTZ",
          toleranceMinutes: 0,
        },
      }),
    );
    expect(sql).toContain("day(p.`timestamp`), 0, 0, 0, 'UTC')");
    expect(sql).toContain("date_part('SECOND', s.`timestamp`), 'UTC')");
    expect(sql).toContain("INTERVAL '0' MINUTE");
  });
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])(
    "rejects unsafe tolerance %s",
    (toleranceMinutes) => {
      expect(
        service.buildQuery({ table: "leaf", join: { ...join, toleranceMinutes } }).isFailure(),
      ).toBe(true);
    },
  );
  it("rejects string timestamps instead of coercing them", () => {
    expect(
      service
        .buildQuery({ table: "leaf", join: { ...join, secondaryTimeType: "STRING" } })
        .isFailure(),
    ).toBe(true);
  });
});

describe("ordered aggregate query inputs", () => {
  const service = new QueryBuilderService();

  it("filters all rows before LAG and only then applies the result limit", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "readings",
        filters: [{ column: "value", operator: "greater_than", value: 5 }],
        aggregation: {
          functions: [{ column: "value", function: "previous", orderColumn: "timestamp" }],
        },
        limit: 2,
      }),
    );
    expect(sql).toBe(
      "SELECT *, CASE WHEN `timestamp` IS NULL THEN NULL ELSE LAG(`value`) OVER (ORDER BY `timestamp` ASC NULLS LAST) END AS `value_previous` FROM (SELECT * FROM readings WHERE `value` > 5) LIMIT 2",
    );
  });

  it("returns a bad request for a raw window mixed with grouped rows", () => {
    const result = service.buildQuery({
      table: "readings",
      aggregation: {
        groupBy: [{ column: "sensor" }],
        functions: [{ column: "value", function: "previous", orderColumn: "timestamp" }],
      },
    });
    expect(result.isFailure()).toBe(true);
    if (result.isFailure()) expect(result.error.statusCode).toBe(400);
  });

  it.each(["latest", "previous"] as const)(
    "keeps a second-table order column referenced only by %s",
    (fn) => {
      const sql = unwrap(
        service.buildQuery({
          table: "readings",
          columns:
            fn === "previous" ? ["id", "value", "second__ordered", "second__station"] : undefined,
          aggregation: {
            functions: [
              {
                column: "value",
                function: fn,
                orderColumn: "second__ordered",
                ...(fn === "previous" ? { partitionColumn: "second__station" } : {}),
              },
            ],
          },
          join: {
            secondary: { table: "weather" },
            primaryColumns: ["id", "timestamp", "station", "value"],
            secondaryColumns: [
              { name: "ordered", alias: "second__ordered" },
              { name: "station", alias: "second__station" },
              { name: "unused", alias: "second__unused" },
            ],
            matchColumn: "station",
            primaryTimeColumn: "timestamp",
            secondaryTimeColumn: "timestamp",
            primaryTimeType: "TIMESTAMP",
            secondaryTimeType: "TIMESTAMP",
            toleranceMinutes: 5,
          },
        }),
      );
      expect(sql).toContain("s.`ordered`");
      if (fn === "previous") expect(sql).toContain("s.`station`");
      expect(sql).not.toContain("s.`unused`");
    },
  );
});

describe("ordering ties", () => {
  const service = new QueryBuilderService();

  it("breaks ties by the row id under any sort", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "measurements",
        ordering: { column: "device_name", direction: "DESC", rowId: "id" },
      }),
    );
    expect(sql).toMatch(/ORDER BY `device_name` DESC, `id` ASC$/);
  });

  it("leaves a distinct read ordered by its values alone", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "measurements",
        columns: ["device_name"],
        distinct: true,
        ordering: { column: "device_name", rowId: "id" },
      }),
    );
    expect(sql).toMatch(/ORDER BY `device_name` ASC$/);
  });
});

describe("number question answers", () => {
  const service = new QueryBuilderService();
  const variants = [
    { columnName: "questions_data", schema: "OBJECT<height: DOUBLE, plot: STRING>" },
  ];
  const height = `try_variant_get(\`questions_data\`, '$["height"]', 'DOUBLE')`;
  const plot = `try_variant_get(\`questions_data\`, '$["plot"]', 'STRING')`;

  it.each(["ASC", "DESC"] as const)(
    "sorts %s with empty answers last and the row id breaking ties",
    (direction) => {
      const sql = unwrap(
        service.buildQuery({
          table: "measurements",
          variants,
          reservedColumns: ["id"],
          ordering: { column: "height", direction, rowId: "id", mode: { kind: "number" } },
        }),
      );

      expect(sql.endsWith(`ORDER BY \`height\` ${direction} NULLS LAST, \`id\` ASC`)).toBe(true);
    },
  );

  it("compares text with the number it holds, so text that is not one matches no row", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "measurements",
        variants,
        filters: [
          { column: "height", operator: "equals", value: "n/a" },
          { column: "height", operator: "in", value: ["10", ""] },
          { column: "height", operator: "greater_than", value: 10 },
          { column: "plot", operator: "equals", value: "007" },
        ],
      }),
    );

    expect(sql).toContain(`${height} = try_cast('n/a' AS DOUBLE)`);
    expect(sql).toContain(`${height} IN (try_cast('10' AS DOUBLE), try_cast('' AS DOUBLE))`);
    expect(sql).toContain(`${height} > 10`);
    expect(sql).toContain(`${plot} = '007'`);
  });

  it.each([
    ["id", "`id`", "BIGINT"],
    ["height", height, undefined],
  ])("drops nonnumeric tokens from %s exclusions", (column, expression, columnType) => {
    const sql = unwrap(
      service.buildQuery({
        table: "measurements",
        variants,
        filters: [
          { column, columnType, operator: "not_in", value: [2, "bad", "1d", "Infinity", "1e400"] },
        ],
      }),
    );

    expect(sql).toContain(`(${expression} NOT IN (2) OR ${expression} IS NULL)`);
  });

  it.each([
    ["FLOAT", "0.1", "CAST('0.1' AS FLOAT)"],
    ["DOUBLE", "0.6923076923076923", "0.6923076923076923"],
    ["BIGINT", "9007199254740991", "9007199254740991"],
    ["DECIMAL(24,20)", "1e-20", "CAST('0.00000000000000000001' AS DECIMAL(24,20))"],
    ["DECIMAL(38,35)", "1", "CAST('1' AS DECIMAL(38,35))"],
  ])("uses an exact comparison literal in a %s exclusion", (columnType, value, literal) => {
    const sql = unwrap(
      service.buildQuery({
        table: "measurements",
        filters: [{ column: "dose", columnType, operator: "not_in", value: [value] }],
      }),
    );

    expect(sql).toContain(`(\`dose\` NOT IN (${literal}) OR \`dose\` IS NULL)`);
  });

  it("ignores an exclusion token that would round to its decimal neighbour", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "measurements",
        filters: [
          {
            column: "dose",
            columnType: "DECIMAL(20,18)",
            operator: "not_in",
            value: ["1.0000000000000001"],
          },
        ],
      }),
    );

    expect(sql).toContain("WHERE TRUE");
  });

  it("preserves the warehouse inclusion literals for a decimal field", () => {
    const read = {
      table: "uploads",
      columns: ["id"],
      variants: [
        { columnName: "uploaded_data", schema: "OBJECT<dose: DECIMAL(38,35)>", suffix: "upload" },
      ],
    };
    const exact = unwrap(
      service.buildQuery({ ...read, filters: [{ column: "dose", operator: "in", value: [1] }] }),
    );
    expect(exact).toContain("IN (1)");

    const legacy = unwrap(
      service.buildQuery({
        ...read,
        filters: [{ column: "dose", operator: "in", value: [1, "1d"] }],
      }),
    );
    expect(legacy).toContain("IN (1, try_cast('1d' AS DOUBLE))");
  });

  it("compares the extracted upload field when it shares its name with the physical column", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "uploads",
        columns: ["id"],
        variants: [
          {
            columnName: "uploaded_data",
            schema: "OBJECT<uploaded_data: DOUBLE>",
            suffix: "upload",
          },
        ],
        filters: [
          { column: "uploaded_data", columnType: "VARIANT", operator: "not_in", value: [2] },
        ],
      }),
    );

    const value = "try_variant_get(`uploaded_data`, '$[\"uploaded_data\"]', 'DOUBLE')";
    expect(sql).toContain(`(${value} NOT IN (2) OR ${value} IS NULL)`);
  });

  it("filters a whole scalar macro output when only the id is projected", () => {
    const sql = unwrap(
      service.buildQuery({
        table: "macro_rows",
        columns: ["id"],
        variants: [{ columnName: "macro_output", schema: "DOUBLE", suffix: "output" }],
        filters: [
          { column: "macro_output", columnType: "VARIANT", operator: "not_in", value: [2] },
        ],
      }),
    );

    const value = "try_variant_get(`macro_output`, '$', 'DOUBLE')";
    expect(sql).toBe(
      `SELECT \`id\`\nFROM macro_rows\nWHERE (${value} NOT IN (2) OR ${value} IS NULL)`,
    );
  });
});
