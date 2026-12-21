import { deviceLabel } from "../../../databricks/services/query-builder/expressions/device-label";
import { QueryBuilderInputError } from "../../../databricks/services/query-builder/query-builder.types";
import type {
  FilterCondition,
  QueryOrdering,
} from "../../../databricks/services/query-builder/query-builder.types";
import { StoreQueryBuilder } from "./store-query-builder";
import { MACRO_RESULTS_TABLE, MEASUREMENTS_TABLE, UPLOADS_TABLE } from "./store-tables";
import type { StoreTable } from "./store-tables";

describe("StoreQueryBuilder", () => {
  const measurements = () => new StoreQueryBuilder().read(MEASUREMENTS_TABLE, "e1");

  it("reads one experiment through its view, and one macro table among its rows by its key", () => {
    const sql = new StoreQueryBuilder()
      .read(MACRO_RESULTS_TABLE, "e'1", "m1")
      .select(["id"])
      .build();

    expect(sql).toBe(
      "SELECT toString(id) AS `id`\nFROM experiment_macro_results(experiment = 'e\\'1')\nWHERE ifNull(macro_id, '') = 'm1'",
    );
  });

  it("keeps the rows flagged on the phone or afterwards, or only the rows neither flagged", () => {
    const only = measurements().select(["id"]).flagged("only", ["7", "9"]).build();
    const exclude = measurements().select(["id"]).flagged("exclude", ["7", "9"]).build();

    const flaggedCondition =
      "(toString(id) IN (SELECT arrayJoin(__flagged_row_ids)) OR arrayExists(annotation -> tupleElement(annotation, 'type') = 'flag', annotations))";
    expect(only).toMatch(/^WITH CAST\(\['7', '9'\] AS Array\(String\)\) AS __flagged_row_ids\n/);
    expect(only).toContain(`WHERE ${flaggedCondition}`);
    expect(exclude).toContain(`WHERE NOT ${flaggedCondition}`);
  });

  it("looks for an upload table's flags only among those added afterwards", () => {
    const sql = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .select(["id"])
      .flagged("only", [])
      .build();

    expect(sql).toContain("WITH CAST([] AS Array(String)) AS __flagged_row_ids");
    expect(sql).toContain("AND toString(id) IN (SELECT arrayJoin(__flagged_row_ids))");
    expect(sql).not.toContain("arrayExists");
  });

  it("projects the view's columns in its order, hiding the payloads and the excepted ones", () => {
    const builder = measurements()
      .parseVariant("questions_data", "OBJECT<plot: STRING>", "answer")
      .except(["experiment_id", "custom_metadata"]);

    const names = builder.outputColumns().map(({ name }) => name);
    expect(names).toEqual([
      "id",
      "device_id",
      "device_name",
      "timestamp",
      "measurement_time_utc",
      "timezone",
      "date",
      "macros",
      "contributor",
      "device",
      "protocol_id",
      "workbook_run_id",
      "workbook_version_id",
      "latitude",
      "longitude",
      "data",
      "processed_timestamp",
      "measurement_time_local",
      "local_time",
      "annotations",
      "plot",
    ]);
    expect(builder.build()).toContain("questions_data['plot'] AS `plot`");
  });

  it("reads and filters the workbook version of a measurement and of a macro result", () => {
    for (const table of [MEASUREMENTS_TABLE, MACRO_RESULTS_TABLE]) {
      const sql = new StoreQueryBuilder()
        .read(table, "e1")
        .select(["id", "workbook_version_id"])
        .filter({ column: "workbook_version_id", operator: "equals", value: "wv1" })
        .build();

      expect(sql).toContain(
        "SELECT toString(id) AS `id`, workbook_version_id AS `workbook_version_id`",
      );
      expect(sql).toContain("workbook_version_id = 'wv1'");
    }
  });

  it("types contributors and devices as the warehouse does, holding their ids", () => {
    const columns = measurements().select(["contributor", "device"]).outputColumns();

    expect(columns).toEqual([
      expect.objectContaining({ name: "contributor", idOf: "contributor" }),
      expect.objectContaining({ name: "device", idOf: "device" }),
    ]);
    const sql = measurements().select(["contributor", "device"]).build();
    expect(sql).toContain("SELECT user_id AS `contributor`, tuple(client_id, CASE WHEN ");
    expect(sql).toContain("nullif(trim(device_name), ''), nullif(trim(client_id), '')");
  });

  it("reads a field from the JSON column by type for a distinct read, anything else as JSON", () => {
    const sql = new StoreQueryBuilder()
      .read(MACRO_RESULTS_TABLE, "e1", "m1")
      .parseVariant(
        "macro_output",
        "OBJECT<PAR: BIGINT, `Plot no.`: DOUBLE, nested: OBJECT<x: DOUBLE>, trace: ARRAY<DOUBLE>, mixed: VARIANT, dead: VOID>",
        "output",
      )
      .select(["PAR", "Plot no.", "nested", "trace", "mixed", "dead"])
      .distinct()
      .build();

    expect(sql).toContain("toString(accurateCastOrNull(macro_output.`PAR`, 'Int64')) AS `PAR`");
    expect(sql).toContain("accurateCastOrNull(macro_output.`Plot no%2E`, 'Float64') AS `Plot no.`");
    expect(sql).toContain(
      "if(length(JSONAllPaths(assumeNotNull(macro_output.^`nested`))) = 0, NULL, toJSONString(macro_output.^`nested`)) AS `nested`",
    );
    expect(sql).toContain("toJSONString(macro_output.`trace`) AS `trace`");
    expect(sql).toContain(
      "if(dynamicType(macro_output.`mixed`) != 'None', toJSONString(macro_output.`mixed`), if(",
    );
    expect(sql).toContain("accurateCastOrNull(macro_output.`dead`, 'String') AS `dead`");
  });

  it("shows a payload's fields from its text, carried once, and filters and sorts by its JSON column", () => {
    const builder = new StoreQueryBuilder()
      .read(MACRO_RESULTS_TABLE, "e1", "m1")
      .parseVariant("macro_output", "OBJECT<`vH+`: VARIANT, PAR: DOUBLE>", "output")
      .parseVariant("questions_data", "OBJECT<plot: STRING>", "answer")
      .select(["id", "vH+", "PAR", "plot"])
      .filter({ column: "PAR", operator: "greater_than", value: 1 })
      .orderBy({ column: "vH+", direction: "ASC" });
    const sql = builder.build();

    expect(builder.outputColumns().map(({ text }) => text)).toEqual([
      undefined,
      { column: "macro_output_text", key: "vH+" },
      { column: "macro_output_text", key: "PAR" },
      undefined,
    ]);
    expect(sql).toContain(
      "SELECT toString(id) AS `id`, macro_output_text AS `vH+`, NULL AS `PAR`, questions_data['plot'] AS `plot`",
    );
    expect(sql).toContain("accurateCastOrNull(macro_output.`PAR`, 'Float64') > 1");
    expect(sql).toContain("ORDER BY if(dynamicType(macro_output.`vH+`) != 'None'");
  });

  it("reads a chart's double payload field as a value from the JSON column", () => {
    const builder = new StoreQueryBuilder()
      .readForChart(MACRO_RESULTS_TABLE, "e1", "m1")
      .parseVariant("macro_output", "OBJECT<PAR: DOUBLE>", "output")
      .select(["id", "PAR"]);
    const sql = builder.build();

    expect(builder.outputColumns().map(({ text }) => text)).toEqual([undefined, undefined]);
    expect(sql).toContain("accurateCastOrNull(macro_output.`PAR`, 'Float64') AS `PAR`");
    expect(sql).not.toContain("macro_output_text");
  });

  it("escapes backslashes in a quoted name, which the store reads as escapes", () => {
    const sql = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<`Temp\\`: BIGINT, `a``b`: STRING>", "upload")
      .select(["Temp\\", "a`b"])
      .distinct()
      .build();

    expect(sql).toContain("uploaded_data.`Temp\\\\`, 'Int64')) AS `Temp\\\\`");
    expect(sql).toContain("uploaded_data.`a\\`b`, 'String') AS `a\\`b`");
  });

  it("reads a payload the feed wrapped because it was no object", () => {
    const sql = new StoreQueryBuilder()
      .read(MACRO_RESULTS_TABLE, "e1", "m2")
      .parseVariant("macro_output", "ARRAY<OBJECT<k: DOUBLE>>", "output")
      .select(["macro_output"])
      .distinct()
      .build();

    expect(sql).toContain("toJSONString(macro_output._items) AS `macro_output`");
  });

  // Through the view the store reads the whole payload of every row to take one path.
  describe("a page's read of a path into a payload", () => {
    const macro = () =>
      new StoreQueryBuilder()
        .read(MACRO_RESULTS_TABLE, "e1", "m1")
        .parseVariant("macro_output", "OBJECT<PAR: DOUBLE, device: STRING>", "output")
        .parseVariant("questions_data", "OBJECT<plot: STRING>", "answer");
    const scope = "ifNull(macro_id, '') = 'm1' AND experiment_id = 'e1'";
    const par = "accurateCastOrNull(macro_output.`PAR`, 'Float64')";

    it("lists a field's distinct values from the table, under the experiment the read sends", () => {
      const builder = macro()
        .select(["device"])
        .distinct()
        .orderBy({ column: "device" })
        .limit(201);

      expect(builder.build()).toBe(
        [
          "SELECT DISTINCT accurateCastOrNull(macro_output.`device`, 'String') AS `device`",
          "FROM macro_results FINAL",
          `WHERE ${scope}`,
          "ORDER BY accurateCastOrNull(macro_output.`device`, 'String') ASC NULLS FIRST",
          "LIMIT 201",
        ].join("\n"),
      );
      expect(builder.readsTables()).toBe(true);
    });

    it("finds and reads a page sorted by a field from the table, showing the payload's text", () => {
      const builder = macro()
        .select(["id", "PAR"])
        .orderBy({ column: "PAR", direction: "DESC" })
        .limit(10)
        .offset(20);

      const key = MACRO_RESULTS_TABLE.key.join(", ");
      const order = `isNaN(${par}) DESC NULLS LAST, ${par} DESC NULLS LAST`;
      expect(builder.build()).toBe(
        [
          "SELECT toString(id) AS `id`, macro_output_text AS `PAR`",
          "FROM macro_results FINAL",
          `WHERE ${scope} AND (${key}) IN (SELECT ${key}`,
          "FROM macro_results FINAL",
          `WHERE ${scope}`,
          `ORDER BY ${order}, ${key}`,
          "LIMIT 10",
          "OFFSET 20)",
          `ORDER BY ${order}`,
        ].join("\n"),
      );
      expect(builder.readsTables()).toBe(true);
    });

    it("reads a page filtered by a field from the table, as its count does", () => {
      const sql = macro()
        .select(["id", "PAR"])
        .filter({ column: "PAR", operator: "greater_than", value: 1 })
        .build();

      expect(sql).toBe(
        [
          "SELECT toString(id) AS `id`, macro_output_text AS `PAR`",
          "FROM macro_results FINAL",
          `WHERE ifNull(macro_id, '') = 'm1' AND ${par} > 1 AND experiment_id = 'e1'`,
        ].join("\n"),
      );
    });

    it("lists a payload the feed wrapped from the table", () => {
      const sql = new StoreQueryBuilder()
        .read(MACRO_RESULTS_TABLE, "e1", "m2")
        .parseVariant("macro_output", "ARRAY<OBJECT<k: DOUBLE>>", "output")
        .select(["macro_output"])
        .distinct()
        .build();

      expect(sql).toContain(
        "FROM macro_results FINAL\nWHERE ifNull(macro_id, '') = 'm2' AND experiment_id = 'e1'",
      );
    });

    it("keeps a page of base columns, answers and the payload's text on the view", () => {
      const page = macro()
        .select(["id", "PAR", "plot"])
        .filter({ column: "plot", operator: "equals", value: "A1" })
        .orderBy({ column: "device_id" })
        .limit(10);
      const values = macro().select(["device_id"]).distinct().orderBy({ column: "device_id" });

      for (const builder of [page, values]) {
        expect(builder.build()).not.toContain("FINAL");
        expect(builder.readsTables()).toBe(false);
      }
    });

    it("reads the table under its alias in a joined page sorted by a field", () => {
      const secondary = new StoreQueryBuilder()
        .readForChart(MACRO_RESULTS_TABLE, "e1", "m2")
        .buildAsOfSecondary({
          column: "device_id",
          time: "timestamp",
          columns: [{ name: "id", alias: "second__id" }],
        });
      const sql = macro()
        .joinAsOf(secondary, { column: "device_id", time: "timestamp", toleranceMinutes: 60 })
        .select(["id", "second__id"])
        .orderBy({ column: "PAR" })
        .limit(10)
        .build();

      expect(sql.split("FROM macro_results AS __asof_primary FINAL ASOF LEFT JOIN (")).toHaveLength(
        3,
      );
      expect(sql).not.toContain("experiment_macro_results");
    });

    it("joins the sheets to the table's rows in a page filtered by a field", () => {
      const sql = macro()
        .parseVariant("custom_metadata", "OBJECT<soil: STRING>", "metadata")
        .metadataSheets([
          { id: "s1", matchOn: "plot", schema: "OBJECT<soil: STRING>", version: "1" },
        ])
        .select(["id", "soil"])
        .filter({ column: "PAR", operator: "greater_than", value: 1 })
        .build();

      expect(sql).toContain(
        [
          "FROM macro_results AS base FINAL",
          "LEFT JOIN (SELECT identifier, fields AS sheet_0_fields FROM experiment_metadata_rows(experiment = 'e1') WHERE sheet_id = 's1') AS sheet_0 ON sheet_0.identifier = base.questions_data['plot']",
          `WHERE ifNull(macro_id, '') = 'm1' AND ${par} > 1 AND experiment_id = 'e1'`,
        ].join("\n"),
      );
    });
  });

  it("compares times, dates and text in the store's own types", () => {
    const sql = measurements()
      .select(["id"])
      .filter({ column: "timestamp", operator: "greater_than", value: "2026-09-14T00:00:00Z" })
      .filter({ column: "date", operator: "equals", value: "2026-09-14" })
      .filter({ column: "device_id", operator: "in", value: [7, "d1"] })
      .filter({ column: "protocol_id", operator: "contains", value: "50%" })
      .build();

    expect(sql).toContain(
      "timestamp > parseDateTime64BestEffortOrNull('2026-09-14T00:00:00Z', 6, 'UTC')",
    );
    expect(sql).toContain(
      "toDate(timestamp) = toDate(parseDateTime64BestEffortOrNull('2026-09-14', 6, 'UTC'))",
    );
    expect(sql).toContain("device_id IN ('7', 'd1')");
    expect(sql).toContain("toString(protocol_id) LIKE '%50%%'");
  });

  it("excludes listed values and keeps nulls without bypassing the table scope", () => {
    const sql = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<treatment: STRING, dose: BIGINT>", "upload")
      .select(["id"])
      .filter({ column: "treatment", operator: "not_in", value: ["Recovery", "O'Brien"] })
      .filter({ column: "dose", operator: "not_in", value: [2, "bad", "1d", "Infinity", "1e400"] })
      .filter({ column: "id", operator: "not_in", value: [2, "bad", "1d", "Infinity", "1e400"] })
      .build();

    const dose = "accurateCastOrNull(uploaded_data.`dose`, 'Int64')";
    const treatment = "accurateCastOrNull(uploaded_data.`treatment`, 'String')";
    expect(sql).toContain(
      `AND (${treatment} NOT IN ('Recovery', 'O\\'Brien') OR ${treatment} IS NULL)`,
    );
    expect(sql).toContain(`AND (${dose} NOT IN (2) OR ${dose} IS NULL)`);
    expect(sql).toContain("AND (id NOT IN (2) OR id IS NULL)");
  });

  it.each(["macros", "timestamp"])("rejects exclusion on raw_data.%s", (column) => {
    expect(() => measurements().filter({ column, operator: "not_in", value: ["x"] })).toThrow(
      QueryBuilderInputError,
    );
  });

  it("compares the extracted upload field when it shares its name with the physical column", () => {
    const sql = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<uploaded_data: DOUBLE>", "upload")
      .select(["id"])
      .filter({ column: "uploaded_data", operator: "not_in", value: [2] })
      .build();

    const value = "(accurateCastOrNull(uploaded_data.`uploaded_data`, 'Float64') + 0)";
    expect(sql).toContain(`(${value} NOT IN (2) OR ${value} IS NULL)`);
  });

  it("reads the upload's original decimal text for exclusions", () => {
    const builder = new StoreQueryBuilder()
      .readForChart(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<dose: DECIMAL(4,2)>", "upload")
      .select(["dose"])
      .orderBy({ column: "dose" });

    expect(builder.build()).not.toContain("uploaded_data_text");
    expect(
      builder.buildFilterCondition({ column: "dose", operator: "greater_than", value: 2.8 }),
    ).not.toContain("uploaded_data_text");
    for (const filter of [
      { column: "dose", operator: "in", value: [2.8] },
      { column: "dose", operator: "equals", value: 2.8 },
      { column: "dose", operator: "not_equals", value: 2.8 },
    ] satisfies FilterCondition[]) {
      expect(builder.buildFilterCondition(filter)).not.toContain("uploaded_data_text");
    }
    expect(
      builder.buildFilterCondition({ column: "dose", operator: "not_in", value: [2.8] }),
    ).toContain("uploaded_data_text");
  });

  it("reads a whole decimal macro output's original text for exclusions", () => {
    const builder = new StoreQueryBuilder()
      .readForChart(MACRO_RESULTS_TABLE, "e1", "m1")
      .parseVariant("macro_output", "DECIMAL(4,2)", "output");

    expect(
      builder.buildFilterCondition({ column: "macro_output", operator: "in", value: [2.8] }),
    ).not.toContain("macro_output_text");
    const sql = builder.buildFilterCondition({
      column: "macro_output",
      operator: "not_in",
      value: [2.8],
    });
    expect(sql).toContain("macro_output_text");
    expect(sql).toContain("NOT IN (toDecimal256('2.8', 2))");
  });

  it("casts a FLOAT field to Float32 for exclusions and uses its existing path for other filters", () => {
    const builder = new StoreQueryBuilder()
      .readForChart(MACRO_RESULTS_TABLE, "e1", "m1")
      .parseVariant("macro_output", "OBJECT<reading: FLOAT>", "output");
    const column = "reading";
    for (const [operator, value] of [
      ["in", [0.1]],
      ["equals", 0.1],
      ["not_equals", 0.1],
    ] as const) {
      const sql = builder.buildFilterCondition({
        column,
        operator,
        value: typeof value === "number" ? value : [...value],
      });
      expect(sql).toContain("accurateCastOrNull(macro_output.`reading`, 'String')");
      expect(sql).not.toContain("Float32");
    }
    const sql = builder.buildFilterCondition({ column, operator: "not_in", value: [0.1] });
    expect(sql).toContain("toFloat32OrNull");
    expect(sql).toContain("NOT IN (toFloat32('0.1'))");
  });

  it("uses the flat sheet's raw field for a decimal exclusion", () => {
    const schema = "OBJECT<dose: DECIMAL(38,35), title: STRING>";
    const sql = new StoreQueryBuilder()
      .readForChart(MEASUREMENTS_TABLE, "e1")
      .metadataSheets([{ id: "s1", matchOn: "column:device_id", schema, version: "1" }])
      .parseVariant("custom_metadata", schema)
      .select(["id"])
      .filter({ column: "dose", operator: "not_in", value: [1] })
      .build();

    expect(sql).toContain("simpleJSONExtractRaw(sheet_0_fields, 'dose')");
    expect(sql).not.toContain("extractAllGroupsVertical");
  });

  it("reads an as-of table's exact decimal only for predicates that refer to that column", () => {
    const second = new StoreQueryBuilder()
      .readForChart(MACRO_RESULTS_TABLE, "e1", "m2")
      .parseVariant("macro_output", "OBJECT<dose: DECIMAL(38,35)>", "output");
    const filter: FilterCondition = { column: "m2__dose", operator: "not_in", value: [1] };
    const match = {
      column: "device_id",
      time: "timestamp",
      columns: [{ name: "dose", alias: "m2__dose" }],
    };
    expect(second.buildAsOfSecondary(match).sql).not.toContain("macro_output_text");
    expect(
      second.buildAsOfSecondary({
        ...match,
        filters: [{ ...filter, operator: "in" }],
      }).sql,
    ).not.toContain("macro_output_text");

    const secondary = second.buildAsOfSecondary({ ...match, filters: [filter] });
    expect(secondary.sql).toContain(
      "accurateCastOrNull(macro_output.`dose`, 'String') AS `m2__dose`",
    );
    expect(secondary.sql).toContain("macro_output_text");
    const primary = measurements().joinAsOf(secondary, {
      column: "device_id",
      time: "timestamp",
      toleranceMinutes: 60,
    });
    expect(primary.columnExpression("m2__dose")).toContain("__asof_secondary.`m2__dose`");
    expect(primary.buildFilterCondition(filter)).toContain(
      "__asof_secondary.__asof_decimal_filter_0",
    );
  });

  it("does not round an exclusion token to a different decimal", () => {
    const sql = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<dose: DECIMAL(4,2)>", "upload")
      .select(["id"])
      .filter({ column: "dose", operator: "not_in", value: [2.835, "2.80", "2.8300000000000001"] })
      .build();

    expect(sql).toContain("NOT IN (toDecimal256('2.8', 2))");
  });

  it("filters a contributor by id, and by the pseudonym an anonymized picker sends", () => {
    const sql = measurements()
      .select(["id"])
      .filter({
        column: "contributor.id",
        operator: "equals",
        value: "Contributor-ABC123",
        contributorPseudonymSalt: "e1",
      })
      .build();

    expect(sql).toContain(
      "concat('Contributor-', substring(hex(SHA256(concat('e1:', user_id))), 1, 6)) = 'Contributor-ABC123'",
    );
  });

  it("filters, sorts and lists a device by the warehouse's label, from the serials it is given", () => {
    const builder = measurements()
      .select(["device.serial_number"])
      .serialNumbers([
        ["thing-1", "SN-1"],
        ["thing-2", "SN-2"],
      ])
      .filter({ column: "device.serial_number", operator: "equals", value: "SN-1" })
      .orderBy({ column: "device.serial_number", direction: "DESC" });
    const sql = builder.build();

    const label = deviceLabel({
      serialNumber:
        "transform(client_id, __device_client_ids, __device_serials, CAST(NULL AS Nullable(String)))",
      deviceName: "device_name",
      deviceId: "device_id",
      clientId: "client_id",
    });
    expect(sql).toMatch(
      /^WITH \['thing-1', 'thing-2'\] AS __device_client_ids, CAST\(\['SN-1', 'SN-2'\] AS Array\(Nullable\(String\)\)\) AS __device_serials\n/,
    );
    expect(sql).toContain(`SELECT ${label} AS \`device.serial_number\``);
    expect(sql).toContain(`WHERE ${label} = 'SN-1'`);
    expect(sql).toContain(`ORDER BY ${label} DESC NULLS LAST`);
    expect(builder.outputColumns()).toEqual([{ name: "device.serial_number", type: "STRING" }]);
  });

  it("sorts a whole device by the registry's order of the ids it is given, then by its label", () => {
    const sql = measurements()
      .select(["id"])
      .orderBy({ column: "device", direction: "ASC" }, [["thing-2"], ["thing-1"]])
      .build();

    expect(sql).toMatch(
      /^WITH \['thing-2', 'thing-1'\] AS __order_ids, CAST\(\[1, 2\] AS Array\(UInt32\)\) AS __order_ranks\n/,
    );
    expect(sql).toContain(
      "ORDER BY arrayElement(__order_ranks, indexOf(__order_ids, client_id)) ASC NULLS FIRST, CASE WHEN ",
    );
    expect(sql).toMatch(/ END ASC NULLS FIRST$/);
  });

  it("writes each list a sorted page reads once, so 2,500 registered devices stay under 1 MiB", () => {
    const devices = Array.from({ length: 2_500 }, (_, index): [string, string] => [
      `mobile_${String(index).padStart(36, "0")}`,
      `MSQ-${String(index).padStart(10, "0")}`,
    ]);
    const sql = measurements()
      .serialNumbers(devices)
      .filter({ column: "device.serial_number", operator: "contains", value: "MSQ" })
      .orderBy(
        { column: "device", direction: "DESC" },
        devices.map(([clientId]) => [clientId]),
      )
      .limit(100)
      .offset(200)
      .build();

    expect(sql.split(devices[1234][0])).toHaveLength(3);
    expect(Buffer.byteLength(sql)).toBeLessThan(1_048_576);
  });

  it("breaks ties by the row id under any sort, as the warehouse does", () => {
    const sql = measurements()
      .orderBy({ column: "device_name", direction: "DESC", rowId: "id" })
      .build();

    expect(sql).toMatch(/ORDER BY device_name DESC NULLS LAST, id ASC$/);
  });

  it("sorts text that holds a number by its value, then by the text and the row id", () => {
    const sql = measurements()
      .parseVariant("questions_data", "OBJECT<plot: STRING>", "answer")
      .select(["plot"])
      .orderBy({ column: "plot", direction: "DESC", rowId: "id", mode: { kind: "numericString" } })
      .build();

    const answer = "questions_data['plot']";
    expect(sql).toContain(`THEN toDecimal128OrNull(trim(BOTH`);
    expect(sql).toContain(`FROM ${answer}), 18) END) DESC, ${answer} DESC NULLS LAST, id ASC`);
  });

  it("reads, sorts and filters a Number question's answers as numbers, as the warehouse does", () => {
    const sql = measurements()
      .parseVariant("questions_data", "OBJECT<height: DOUBLE, plot: STRING>", "answer")
      .select(["height"])
      .filter({ column: "height", operator: "equals", value: "n/a" })
      .filter({ column: "height", operator: "greater_than", value: 10 })
      .filter({ column: "plot", operator: "equals", value: "007" })
      .orderBy({ column: "height", direction: "DESC", rowId: "id", mode: { kind: "number" } })
      .build();

    const answer = "questions_data['height']";
    const height = `toFloat64OrNull(replaceRegexpOne(replaceRegexpAll(${answer}, `;
    expect(sql).toContain(`SELECT ${height}`);
    expect(sql).toContain("toFloat64OrNull(replaceRegexpOne(replaceRegexpAll('n/a', ");
    expect(sql).toContain(") > 10");
    expect(sql).toContain("questions_data['plot'] = '007'");
    expect(sql).toMatch(
      /ORDER BY isNaN\(toFloat64OrNull\(.*\)\) DESC NULLS LAST, toFloat64OrNull\(.*\) DESC NULLS LAST, id ASC$/,
    );
  });

  it("sorts a double with NaN above every number, as Spark does, and text without", () => {
    const sorted = (column: string) =>
      new StoreQueryBuilder()
        .read(UPLOADS_TABLE, "e1", "t1")
        .parseVariant("uploaded_data", "OBJECT<h: DOUBLE, plot: STRING>", "upload")
        .select([column])
        .orderBy({ column, direction: "ASC" })
        .build();

    const h = "accurateCastOrNull(uploaded_data.`h`, 'Float64')";
    expect(sorted("h")).toContain(`ORDER BY isNaN(${h}) ASC NULLS FIRST, ${h} ASC NULLS FIRST`);
    expect(sorted("plot")).not.toContain("isNaN");
  });

  it("compares a payload's BIGINT with text as two doubles, as Spark does", () => {
    const sql = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<plot: BIGINT>", "upload")
      .select(["plot"])
      .filter({ column: "plot", operator: "in", value: ["9007199254740993"] })
      .filter({ column: "plot", operator: "greater_than", value: 5 })
      .filter({ column: "plot", operator: "contains", value: "900" })
      .build();

    const plot = "accurateCastOrNull(uploaded_data.`plot`, 'Int64')";
    expect(sql).toContain(`toFloat64(${plot}) IN (toFloat64OrNull(`);
    expect(sql).toContain(`${plot} > 5`);
    expect(sql).not.toContain(`toFloat64(${plot}) > 5`);
    expect(sql).toContain(`toString(${plot}) LIKE '%900%'`);
  });

  it("reads an in list once per value, not once per value for each value", () => {
    const values = Array.from({ length: 1_000 }, (_, index) => index);
    let reads = 0;
    const counted = new Proxy(values, {
      get(target, property, receiver) {
        if (typeof property === "string" && /^\d+$/.test(property)) {
          reads += 1;
        }
        const value: unknown = Reflect.get(target, property, receiver);
        return value;
      },
    });

    const sql = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<plot: BIGINT>", "upload")
      .select(["plot"])
      .filter({ column: "plot", operator: "in", value: counted })
      .build();

    expect(sql).toContain("IN (0, 1, 2,");
    expect(reads).toBeLessThan(5 * values.length);
  });

  it("sorts a contributor's name by the place of each row's id, with Spark's null order", () => {
    const sql = measurements()
      .select(["id"])
      .orderBy({ column: "contributor.name", direction: "ASC" }, [["u2"], ["u1"]])
      .build();

    expect(sql).toMatch(
      /^WITH \['u2', 'u1'\] AS __order_ids, CAST\(\[1, 2\] AS Array\(UInt32\)\) AS __order_ranks\n/,
    );
    expect(sql).toContain(
      "ORDER BY arrayElement(__order_ranks, indexOf(__order_ids, user_id)) ASC NULLS FIRST",
    );
  });

  it("gives ids that tie one place, so the row id orders their rows", () => {
    const sql = measurements()
      .select(["id"])
      .orderBy({ column: "contributor.name", direction: "ASC", rowId: "id" }, [
        ["u2"],
        ["u1", "u3"],
      ])
      .build();

    expect(sql).toMatch(
      /^WITH \['u2', 'u1', 'u3'\] AS __order_ids, CAST\(\[1, 2, 2\] AS Array\(UInt32\)\) AS __order_ranks\n/,
    );
    expect(sql).toMatch(
      /ORDER BY arrayElement\(__order_ranks, indexOf\(__order_ids, user_id\)\) ASC NULLS FIRST, id ASC$/,
    );
  });

  it("renames a payload field that takes the name of a list the statement holds", () => {
    const builder = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<__order_ids: STRING>", "upload")
      .select(["id", "__order_ids_upload"])
      .orderBy({ column: "contributor.name", direction: "ASC" }, [["u1"]]);
    const sql = builder.build();

    expect(builder.outputColumns().map(({ name }) => name)).toEqual(["id", "__order_ids_upload"]);
    expect(sql).toMatch(/^WITH \['u1'\] AS __order_ids, /);
    expect(sql).toContain("uploaded_data_text AS `__order_ids_upload`");
  });

  it("counts an aggregate's rows onto each of them before it sorts and stops, and renames no field for it", () => {
    const aggregate = "SELECT `plot`, count() AS `n` FROM (SELECT 1) GROUP BY `plot`";
    const clauses = " ORDER BY `plot` ASC NULLS FIRST LIMIT 3";
    const fields = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<__total_rows: BIGINT>", "upload");

    expect(new StoreQueryBuilder().countAggregateRows().sortedAggregate(aggregate, clauses)).toBe(
      `SELECT *, count() OVER () AS \`__total_rows\` FROM (${aggregate})${clauses}`,
    );
    expect(new StoreQueryBuilder().sortedAggregate(aggregate, clauses)).toBe(
      `SELECT * FROM (${aggregate})${clauses}`,
    );
    expect(fields.outputColumns().map(({ name }) => name)).toContain("__total_rows");
  });

  it("sorts and filters a field by its extraction, never by its output name", () => {
    const sql = new StoreQueryBuilder()
      .read(UPLOADS_TABLE, "e1", "t1")
      .parseVariant("uploaded_data", "OBJECT<user_id: STRING>", "upload")
      .select(["user_id"])
      .distinct()
      .orderBy({ column: "user_id", direction: "ASC" })
      .limit(11)
      .offset(10)
      .build();

    expect(sql).toBe(
      [
        "SELECT DISTINCT accurateCastOrNull(uploaded_data.`user_id`, 'String') AS `user_id`",
        "FROM uploads FINAL",
        "WHERE ifNull(upload_table_id, '') = 't1' AND experiment_id = 'e1'",
        "ORDER BY accurateCastOrNull(uploaded_data.`user_id`, 'String') ASC NULLS FIRST",
        "LIMIT 11",
        "OFFSET 10",
      ].join("\n"),
    );
  });

  it("finds a sorted page's rows by key first, then reads only those rows", () => {
    const sql = new StoreQueryBuilder()
      .read(MACRO_RESULTS_TABLE, "e1", "m1")
      .select(["id"])
      .filter({ column: "device_id", operator: "equals", value: "d1" })
      .orderBy({ column: "timestamp", direction: "DESC" })
      .limit(10)
      .offset(20)
      .build();

    const key =
      "ifNull(macro_id, ''), timestamp, raw_id, ifNull(macro_filename, ''), ifNull(device_id, '')";
    expect(sql).toBe(
      [
        "SELECT toString(id) AS `id`",
        "FROM experiment_macro_results(experiment = 'e1')",
        `WHERE ifNull(macro_id, '') = 'm1' AND (${key}) IN (SELECT ${key}`,
        "FROM experiment_macro_results(experiment = 'e1')",
        "WHERE ifNull(macro_id, '') = 'm1' AND device_id = 'd1'",
        `ORDER BY timestamp DESC NULLS LAST, ${key}`,
        "LIMIT 10",
        "OFFSET 20)",
        "ORDER BY timestamp DESC NULLS LAST",
      ].join("\n"),
    );
  });

  // Through the view the store sorts every row; the table's own FINAL reads them in its key's order.
  describe("a page sorted up the key column its rows run along", () => {
    it("finds and reads the page from the table, under the experiment the read sends", () => {
      const builder = new StoreQueryBuilder()
        .read(MACRO_RESULTS_TABLE, "e1", "m1")
        .select(["id"])
        .filter({ column: "device_id", operator: "equals", value: "d1" })
        .orderBy({ column: "timestamp", rowId: "id" })
        .limit(10)
        .offset(20);

      const key = MACRO_RESULTS_TABLE.key.join(", ");
      const scope = "ifNull(macro_id, '') = 'm1' AND experiment_id = 'e1'";
      expect(builder.build()).toBe(
        [
          "SELECT toString(id) AS `id`",
          "FROM macro_results FINAL",
          `WHERE ${scope} AND (${key}) IN (SELECT ${key}`,
          "FROM macro_results FINAL",
          "WHERE ifNull(macro_id, '') = 'm1' AND device_id = 'd1' AND experiment_id = 'e1'",
          `ORDER BY timestamp ASC NULLS FIRST, id ASC, ${key}`,
          "LIMIT 10",
          "OFFSET 20)",
          "ORDER BY timestamp ASC NULLS FIRST, id ASC",
        ].join("\n"),
      );
      expect(builder.readsTables()).toBe(true);
    });

    it.each([
      ["raw data by its capture time", MEASUREMENTS_TABLE, undefined, "timestamp"],
      ["raw data by its UTC time", MEASUREMENTS_TABLE, undefined, "measurement_time_utc"],
      ["a macro table by its UTC time", MACRO_RESULTS_TABLE, "m1", "measurement_time_utc"],
      ["an upload table by its upload time", UPLOADS_TABLE, "t1", "uploaded_at"],
    ])(
      "reads a page of %s from the table, held to the read's experiment",
      (_, table, identifier, column) => {
        const builder = new StoreQueryBuilder()
          .read(table, "e1", identifier)
          .select(["id"])
          .orderBy({ column, direction: "ASC" })
          .limit(10);

        const sql = builder.build();
        expect(sql).toContain(`\nFROM ${table.table} FINAL\n`);
        expect(sql.match(/experiment_id = 'e1'/g)).toHaveLength(2);
        expect(builder.readsTables()).toBe(true);
      },
    );

    // FINAL reads no key in reverse order, and a column the key does not lead with is sorted anyway.
    it.each([
      ["sorted down", { column: "timestamp", direction: "DESC" }, MACRO_RESULTS_TABLE, "m1", 10],
      ["sorted by its date", { column: "date" }, MEASUREMENTS_TABLE, undefined, 10],
      ["sorted by a later key column", { column: "id" }, MEASUREMENTS_TABLE, undefined, 10],
      [
        "of every macro sorted by time",
        { column: "timestamp" },
        MACRO_RESULTS_TABLE,
        undefined,
        10,
      ],
      [
        "sorted by time as numbers",
        { column: "timestamp", mode: { kind: "number" } },
        MEASUREMENTS_TABLE,
        undefined,
        10,
      ],
      ["without a limit", { column: "timestamp" }, MEASUREMENTS_TABLE, undefined, undefined],
    ] satisfies [string, QueryOrdering, StoreTable, string | undefined, number | undefined][])(
      "keeps a page %s on the view",
      (_, ordering, table, identifier, limit) => {
        const builder = new StoreQueryBuilder()
          .read(table, "e1", identifier)
          .select(["id"])
          .orderBy(ordering);
        if (limit !== undefined) {
          builder.limit(limit);
        }

        expect(builder.build()).not.toContain("FINAL");
        expect(builder.readsTables()).toBe(false);
      },
    );

    it("keeps the time's distinct values on the view", () => {
      const builder = measurements()
        .select(["timestamp"])
        .distinct()
        .orderBy({ column: "timestamp" })
        .limit(201);

      expect(builder.build()).not.toContain("FINAL");
      expect(builder.readsTables()).toBe(false);
    });
  });

  describe("custom metadata", () => {
    const sheets = [
      {
        id: "s1",
        matchOn: "plot",
        schema: "OBJECT<area: DECIMAL(4,2), soil: STRING>",
        version: "1",
      },
      { id: "s2", matchOn: "column:device_id", schema: "OBJECT<area: BIGINT>", version: "2" },
      { id: "s3", matchOn: "column:timezone", schema: "OBJECT<soil: STRING>", version: "3" },
    ];
    const withMetadata = () =>
      measurements()
        .parseVariant("custom_metadata", "OBJECT<area: DECIMAL(4,2), soil: STRING>", "metadata")
        .metadataSheets(sheets);
    const key = "timestamp, id, ifNull(device_id, '')";

    it("reads a field's text from the newest sheet holding it, a decimal at its scale", () => {
      const sql = withMetadata().select(["area"]).build();

      const text =
        "multiIf(simpleJSONHas(sheet_1_fields, 'area'), simpleJSONExtractRaw(sheet_1_fields, 'area'), simpleJSONHas(sheet_0_fields, 'area'), simpleJSONExtractRaw(sheet_0_fields, 'area'), NULL)";
      expect(sql).toContain(
        `toDecimalString(accurateCastOrNull(${text}, 'Decimal(4, 2)'), 2) AS \`area\``,
      );
    });

    it("reads a sheet whose rows hold objects by their top-level keys alone", () => {
      const nested = "OBJECT<extra: OBJECT<soil: STRING>, soil: STRING>";
      const sql = measurements()
        .parseVariant("custom_metadata", nested, "metadata")
        .metadataSheets([{ id: "s1", matchOn: "plot", schema: nested, version: "1" }])
        .select(["soil"])
        .build();

      expect(sql).toContain(
        "JSONExtract(multiIf(JSONHas(sheet_0_fields, 'soil'), JSONExtractRaw(sheet_0_fields, 'soil'), NULL), 'Nullable(String)') AS `soil`",
      );
    });

    it("reads a sheet with a mix of kinds by its top-level keys alone, since a mix can hold an object", () => {
      const sql = measurements()
        .parseVariant(
          "custom_metadata",
          "OBJECT<extra: VARIANT, soil: STRING, tags: ARRAY<VARIANT>>",
          "metadata",
        )
        .metadataSheets([
          {
            id: "s1",
            matchOn: "plot",
            schema: "OBJECT<extra: VARIANT, soil: STRING>",
            version: "1",
          },
          {
            id: "s2",
            matchOn: "plot",
            schema: "OBJECT<soil: STRING, tags: ARRAY<VARIANT>>",
            version: "2",
          },
        ])
        .select(["soil"])
        .build();

      expect(sql).toContain(
        "multiIf(JSONHas(sheet_1_fields, 'soil'), JSONExtractRaw(sheet_1_fields, 'soil'), JSONHas(sheet_0_fields, 'soil'), JSONExtractRaw(sheet_0_fields, 'soil'), NULL)",
      );
    });

    it("asks only the sheets whose schema holds the field", () => {
      const sql = withMetadata().select(["soil"]).build();

      expect(sql).toContain(
        "JSONExtract(multiIf(simpleJSONHas(sheet_0_fields, 'soil'), simpleJSONExtractRaw(sheet_0_fields, 'soil'), NULL), 'Nullable(String)') AS `soil`",
      );
    });

    it("keeps a page of many wide sheets within the store's query size", () => {
      const wide = Array.from({ length: 20 }, (_, sheet) => {
        const fields = Array.from({ length: 32 }, (_, field) => `s${sheet}_field_${field}: DOUBLE`);
        return {
          id: `s${sheet}`,
          matchOn: "plot",
          schema: `OBJECT<${fields.join(", ")}>`,
          version: "1",
        };
      });
      const schema = `OBJECT<${wide.map(({ schema }) => schema.slice("OBJECT<".length, -1)).join(", ")}>`;

      const sql = measurements()
        .parseVariant("custom_metadata", schema, "metadata")
        .metadataSheets(wide)
        .orderBy({ column: "id", direction: "ASC" })
        .limit(20)
        .build();

      expect(Buffer.byteLength(sql)).toBeLessThan(1024 * 1024);
    });

    it("reads a payload, a reserved name or a sheet given after it first read the fields", () => {
      const builder = measurements().parseVariant(
        "questions_data",
        "OBJECT<plot: STRING>",
        "answer",
      );
      const names = () => builder.outputColumns().map(({ name }) => name);
      expect(names()).toContain("plot");

      builder.reserve(["plot"]);
      expect(names()).toContain("plot_answer");

      builder.parseVariant("custom_metadata", "OBJECT<soil: STRING>", "metadata");
      expect(names()).toContain("soil");
      expect(builder.build()).toContain(
        "JSONExtract(CAST(NULL AS Nullable(String)), 'Nullable(String)') AS `soil`",
      );

      builder.metadataSheets([
        { id: "s1", matchOn: "plot", schema: "OBJECT<soil: STRING>", version: "1" },
      ]);
      expect(builder.build()).toContain(
        "JSONExtract(multiIf(simpleJSONHas(sheet_0_fields, 'soil'), simpleJSONExtractRaw(sheet_0_fields, 'soil'), NULL), 'Nullable(String)') AS `soil`",
      );
    });

    it("compares a decimal field with a plain number as Spark does, as a decimal of its own scale", () => {
      const sql = withMetadata()
        .select(["id"])
        .filter({ column: "area", operator: "equals", value: 1.155 })
        .build();

      expect(sql).toContain("= toDecimal256('1.155', 3)");
    });

    it("looks for text in a decimal as its cell shows it, at its scale", () => {
      const sql = withMetadata()
        .select(["id"])
        .filter({ column: "area", operator: "contains", value: "5.00" })
        .build();

      expect(sql).toMatch(
        /toDecimalString\(accurateCastOrNull\(.+, 'Decimal\(4, 2\)'\), 2\) LIKE '%5\.00%'/,
      );
    });

    it("compares a decimal field with text as two doubles, as Spark does", () => {
      const sql = withMetadata()
        .select(["id"])
        .filter({ column: "area", operator: "in", value: ["1.15"] })
        .build();

      expect(sql).toMatch(
        /toFloat64\(accurateCastOrNull\(.+, 'Decimal\(4, 2\)'\)\) IN \(toFloat64OrNull\(/,
      );
    });

    it("compares a number listed with text as a double too, as the decimal field then reads", () => {
      const sql = withMetadata()
        .select(["id"])
        .filter({ column: "area", operator: "in", value: [1.15, "garbage"] })
        .build();

      expect(sql).toMatch(
        /toFloat64\(accurateCastOrNull\(.+, 'Decimal\(4, 2\)'\)\) IN \(toFloat64\(1\.15\), toFloat64OrNull\(/,
      );
    });

    it("compares both bounds of a range with one text bound as doubles, and a plain range as decimals", () => {
      const range = (value: [string | number, string | number]) =>
        withMetadata()
          .select(["id"])
          .filter({ column: "area", operator: "between", value })
          .build();

      expect(range([1.15, "5"])).toMatch(
        /toFloat64\(accurateCastOrNull\(.+, 'Decimal\(4, 2\)'\)\) BETWEEN toFloat64\(1\.15\) AND toFloat64OrNull\(/,
      );
      expect(range([1.15, 5])).toMatch(
        /accurateCastOrNull\(.+, 'Decimal\(4, 2\)'\) BETWEEN toDecimal256\('1\.15', 2\) AND toDecimal256\('5', 0\)/,
      );
      expect(range(["1.15", "5"])).toMatch(
        /toFloat64\(accurateCastOrNull\(.+, 'Decimal\(4, 2\)'\)\) BETWEEN toFloat64OrNull\(.+\) AND toFloat64OrNull\(/,
      );
    });

    it("unquotes a text field, keeps a mix of kinds as its JSON, and reads null as none only where typed", () => {
      const mixedSchema = "OBJECT<mixed: VARIANT, soil: STRING, tags: ARRAY<STRING>>";
      const sql = measurements()
        .parseVariant("custom_metadata", mixedSchema, "metadata")
        .metadataSheets([{ id: "s1", matchOn: "plot", schema: mixedSchema, version: "1" }])
        .select(["soil", "mixed", "tags"])
        .build();

      expect(sql).toContain(
        "JSONExtract(multiIf(JSONHas(sheet_0_fields, 'soil'), JSONExtractRaw(sheet_0_fields, 'soil'), NULL), 'Nullable(String)') AS `soil`",
      );
      expect(sql).toContain(
        "multiIf(JSONHas(sheet_0_fields, 'mixed'), JSONExtractRaw(sheet_0_fields, 'mixed'), NULL) AS `mixed`",
      );
      expect(sql).toContain(
        "nullIf(multiIf(JSONHas(sheet_0_fields, 'tags'), JSONExtractRaw(sheet_0_fields, 'tags'), NULL), 'null') AS `tags`",
      );
    });

    it("joins each sheet a row can match, by an answer or the device, onto a sorted page's own rows", () => {
      const sql = withMetadata()
        .select(["id", "soil"])
        .orderBy({ column: "id", direction: "ASC" })
        .limit(10)
        .build();

      const lines = sql.split("\n");
      expect(lines.slice(1, 5)).toEqual([
        "FROM experiment_measurements(experiment = 'e1') AS base",
        "LEFT JOIN (SELECT identifier, fields AS sheet_0_fields FROM experiment_metadata_rows(experiment = 'e1') WHERE sheet_id = 's1') AS sheet_0 ON sheet_0.identifier = base.questions_data['plot']",
        "LEFT JOIN (SELECT identifier, fields AS sheet_1_fields FROM experiment_metadata_rows(experiment = 'e1') WHERE sheet_id = 's2') AS sheet_1 ON sheet_1.identifier = base.device_id",
        `WHERE (${key}) IN (SELECT ${key}`,
      ]);
      expect(lines[5]).toBe("FROM experiment_measurements(experiment = 'e1')");
      expect(sql).not.toContain("'s3'");
    });

    it("joins the whole table's metadata to pick a page by a metadata field", () => {
      const sql = withMetadata()
        .select(["id"])
        .filter({ column: "soil", operator: "equals", value: "loam" })
        .orderBy({ column: "id", direction: "ASC" })
        .limit(10)
        .build();

      const page = sql.slice(sql.indexOf(`IN (SELECT ${key}`));
      expect(page).toMatch(
        /^IN \(SELECT [^\n]+\nFROM experiment_measurements\(experiment = 'e1'\) AS base\nLEFT JOIN \(SELECT identifier, fields AS sheet_0_fields /,
      );
    });

    it("joins nothing for a read that names no metadata, or a table whose rows take none", () => {
      const plain = withMetadata().select(["id"]).orderBy({ column: "id" }).limit(10).build();
      const upload = new StoreQueryBuilder()
        .read(UPLOADS_TABLE, "e1", "t1")
        .metadataSheets(sheets)
        .select(["custom_metadata"])
        .build();

      expect(plain).not.toContain("experiment_metadata_rows");
      expect(upload).toBe(
        "SELECT CAST(NULL AS Nullable(String)) AS `custom_metadata`\nFROM experiment_uploads(experiment = 'e1')\nWHERE ifNull(upload_table_id, '') = 't1'",
      );
    });
  });

  it("reads an unsorted page as one statement, which stops at its limit", () => {
    const sql = measurements().select(["id"]).limit(5).build();

    expect(sql).toBe(
      "SELECT toString(id) AS `id`\nFROM experiment_measurements(experiment = 'e1')\nLIMIT 5",
    );
  });

  describe("a chart's rows read from the table", () => {
    const chart = () => new StoreQueryBuilder().readForChart(MEASUREMENTS_TABLE, "e1");
    const KEY = "timestamp, id, ifNull(device_id, '')";
    const byDevice: FilterCondition = { column: "device_id", operator: "equals", value: "d1" };
    const captureRange: FilterCondition = {
      column: "timestamp",
      operator: "between",
      value: ["2026-07-01", "2026-07-08"],
    };
    const findsKeysFirst = `(${KEY}) IN (SELECT ${KEY}`;

    it("reads the table's own columns filtered by the key as one statement, the key's filter before FINAL merges", () => {
      const sql = chart()
        .select(["processed_timestamp", "id"])
        .filter(byDevice)
        .filter(captureRange)
        .orderBy({ column: "processed_timestamp", direction: "DESC", rowId: "id" })
        .limit(100_001)
        .offset(20)
        .build();

      expect(sql).toBe(
        [
          "SELECT processed_timestamp AS `processed_timestamp`, toString(id) AS `id`",
          "FROM measurements FINAL",
          `PREWHERE device_id = 'd1' AND ${chart().buildFilterCondition(captureRange)}`,
          "WHERE experiment_id = 'e1'",
          `ORDER BY processed_timestamp DESC NULLS LAST, id ASC, ${KEY}`,
          "LIMIT 100001",
          "OFFSET 20",
        ].join("\n"),
      );
    });

    it("reads a device's rows sorted along the key as one statement, its range of the sort's column too", () => {
      const sql = chart()
        .select(["measurement_time_utc", "device", "annotations"])
        .filter(captureRange)
        .filter(byDevice)
        .orderBy({ column: "measurement_time_utc", direction: "DESC", rowId: "id" })
        .limit(100_001)
        .build();

      expect(sql).not.toContain("IN (SELECT");
      expect(sql).toContain(
        `FROM measurements FINAL\nPREWHERE ${chart().buildFilterCondition(captureRange)} AND device_id = 'd1'\nWHERE experiment_id = 'e1'\n`,
      );
      expect(
        sql.endsWith(`\nORDER BY timestamp DESC NULLS LAST, id ASC, ${KEY}\nLIMIT 100001`),
      ).toBe(true);
    });

    it("keeps the device's serials in the one statement", () => {
      const sql = chart()
        .serialNumbers([["reg-1", "SN1"]])
        .select(["device", "id"])
        .filter(byDevice)
        .orderBy({ column: "timestamp", rowId: "id" })
        .limit(10)
        .build();

      expect(sql).toMatch(/^WITH \['reg-1'\] AS __device_client_ids, /);
      expect(sql).toContain("\nSELECT tuple(client_id, ");
      expect(sql).not.toContain("IN (SELECT timestamp");
    });

    it.each([
      [
        "a payload's field it shows",
        () =>
          chart()
            .parseVariant("data", "OBJECT<phi2: DOUBLE>", "data")
            .select(["timestamp", "phi2"])
            .filter(byDevice)
            .orderBy({ column: "timestamp" }),
      ],
      [
        "a payload's field it filters by",
        () =>
          chart()
            .parseVariant("questions_data", "OBJECT<plot: STRING>", "answer")
            .select(["timestamp", "id"])
            .filter(byDevice)
            .filter({ column: "plot", operator: "equals", value: "A1" })
            .orderBy({ column: "timestamp" }),
      ],
      [
        "a payload's field it sorts by",
        () =>
          chart()
            .parseVariant("data", "OBJECT<phi2: DOUBLE>", "data")
            .select(["timestamp", "id"])
            .filter(byDevice)
            .orderBy({ column: "phi2" }),
      ],
      [
        "a whole payload",
        () =>
          chart().select(["timestamp", "data"]).filter(byDevice).orderBy({ column: "timestamp" }),
      ],
      [
        "a sheet's field",
        () =>
          chart()
            .parseVariant("custom_metadata", "OBJECT<soil: STRING>", "metadata")
            .metadataSheets([
              { id: "s1", matchOn: "plot", schema: "OBJECT<soil: STRING>", version: "1" },
            ])
            .select(["timestamp", "soil"])
            .filter(byDevice)
            .orderBy({ column: "timestamp" }),
      ],
      [
        "a sort off the key that no key filter narrows",
        () =>
          chart()
            .select(["processed_timestamp", "id"])
            .filter({ column: "latitude", operator: "greater_than", value: 50 })
            .orderBy({ column: "processed_timestamp" }),
      ],
      // Without a key filter, FINAL reads every shown column up to the page's last row.
      [
        "a sort along the key with no filter",
        () =>
          chart().select(["timestamp", "device", "annotations"]).orderBy({ column: "timestamp" }),
      ],
      [
        "a sort along the key going down",
        () =>
          chart()
            .select(["timestamp", "id"])
            .orderBy({ column: "measurement_time_utc", direction: "DESC" }),
      ],
      [
        "a sort along the key that only a filter outside the key narrows",
        () =>
          chart()
            .select(["timestamp", "id"])
            .filter({
              column: "processed_timestamp",
              operator: "between",
              value: ["2026-07-01", "2026-07-02"],
            })
            .orderBy({ column: "timestamp" }),
      ],
      // FINAL reads every shown column of the rows the key keeps, which another filter may drop.
      [
        "a key filter beside one that waits for FINAL",
        () =>
          chart()
            .select(["timestamp", "id"])
            .filter(byDevice)
            .filter({ column: "latitude", operator: "greater_than", value: 50 })
            .orderBy({ column: "latitude" }),
      ],
      [
        "a device's flagged rows",
        () =>
          chart()
            .select(["timestamp", "id"])
            .filter(byDevice)
            .flagged("only", ["7"])
            .orderBy({ column: "timestamp" }),
      ],
      // The key's index bounds the keys-first statement to the range too.
      [
        "a range of capture times sorted by capture time",
        () =>
          chart()
            .select(["timestamp", "id"])
            .filter(captureRange)
            .orderBy({ column: "measurement_time_utc", direction: "DESC" }),
      ],
      [
        "a sort by the order of ids it is given",
        () =>
          chart()
            .select(["timestamp", "id"])
            .orderBy({ column: "contributor" }, [["u1"]]),
      ],
    ])("finds the keys first for a read of %s", (_, read) => {
      const sql = read().limit(100_001).build();

      expect(sql).toContain(findsKeysFirst);
      expect(sql).not.toContain("PREWHERE");
    });

    // One macro's or upload table's rows run along their time, as a whole experiment's do.
    it.each([
      ["a macro", MACRO_RESULTS_TABLE, "m1", "timestamp"],
      ["an upload table", UPLOADS_TABLE, "t1", "uploaded_at"],
    ])(
      "finds the keys first for %s's range of times sorted by its time",
      (_, table, name, time) => {
        const scopedKey = table.key.join(", ");
        const sql = new StoreQueryBuilder()
          .readForChart(table, "e1", name)
          .select([time, "id"])
          .filter({ column: time, operator: "greater_than", value: "2026-07-01" })
          .orderBy({ column: time, direction: "DESC" })
          .limit(100_001)
          .build();

        expect(sql).toContain(`(${scopedKey}) IN (SELECT ${scopedKey}`);
        expect(sql).not.toContain("PREWHERE");
      },
    );

    it.each([
      ["a macro", MACRO_RESULTS_TABLE, "m1", "timestamp"],
      ["an upload table", UPLOADS_TABLE, "t1", "uploaded_at"],
    ])(
      "reads %s's range of times sorted by another column as one statement",
      (_, table, name, time) => {
        const range: FilterCondition = {
          column: time,
          operator: "greater_than",
          value: "2026-07-01",
        };
        const builder = new StoreQueryBuilder().readForChart(table, "e1", name);
        const sql = builder
          .select([time, "id"])
          .filter(range)
          .orderBy({ column: "id", direction: "DESC" })
          .limit(100_001)
          .build();

        expect(sql).not.toContain("IN (SELECT");
        expect(sql).toContain(`\nPREWHERE ${builder.buildFilterCondition(range)}\n`);
      },
    );

    // The read's scope already holds it to that macro or upload table, so the filter drops no row.
    it.each([
      ["a macro", MACRO_RESULTS_TABLE, "m1", "macro_id"],
      ["an upload table", UPLOADS_TABLE, "t1", "upload_table_id"],
    ])("finds the keys first for %s filtered again by itself", (_, table, name, column) => {
      const scopedKey = table.key.join(", ");
      const sql = new StoreQueryBuilder()
        .readForChart(table, "e1", name)
        .select(["id"])
        .filter({ column, operator: "equals", value: name })
        .orderBy({ column: "id", direction: "DESC" })
        .limit(100_001)
        .build();

      expect(sql).toContain(`(${scopedKey}) IN (SELECT ${scopedKey}`);
      expect(sql).not.toContain("PREWHERE");
    });

    it.each<[string, FilterCondition[], string]>([
      [
        "itself and a device",
        [{ column: "macro_id", operator: "equals", value: "m1" }, byDevice],
        "PREWHERE macro_id = 'm1' AND device_id = 'd1'\nWHERE ifNull(macro_id, '') = 'm1' AND experiment_id = 'e1'\n",
      ],
      [
        "another macro",
        [{ column: "macro_id", operator: "equals", value: "m2" }],
        "PREWHERE macro_id = 'm2'\nWHERE ifNull(macro_id, '') = 'm1' AND experiment_id = 'e1'\n",
      ],
    ])("reads a macro filtered by %s as one statement", (_, filters, clauses) => {
      const builder = new StoreQueryBuilder()
        .readForChart(MACRO_RESULTS_TABLE, "e1", "m1")
        .select(["id"]);
      for (const filter of filters) {
        builder.filter(filter);
      }
      const sql = builder.orderBy({ column: "id", direction: "DESC" }).limit(100_001).build();

      expect(sql).not.toContain("IN (SELECT");
      expect(sql).toContain(`\nFROM macro_results FINAL\n${clauses}`);
    });

    it("finds the keys first beside a second table, and on a page through the view", () => {
      const secondary = new StoreQueryBuilder()
        .readForChart(MACRO_RESULTS_TABLE, "e1", "m2")
        .buildAsOfSecondary({
          column: "device_id",
          time: "timestamp",
          columns: [{ name: "id", alias: "second__id" }],
        });
      const joinedChart = chart()
        .joinAsOf(secondary, { column: "device_id", time: "timestamp", toleranceMinutes: 60 })
        .select(["timestamp", "id"])
        .filter(byDevice)
        .orderBy({ column: "timestamp" })
        .limit(10)
        .build();
      const page = measurements()
        .select(["timestamp", "id"])
        .filter(byDevice)
        .orderBy({ column: "timestamp" })
        .limit(10)
        .build();

      expect(joinedChart).toContain(findsKeysFirst);
      expect(joinedChart).not.toContain("PREWHERE");
      expect(page).toContain(findsKeysFirst);
      expect(page).not.toContain("PREWHERE");
    });

    it.each<[string, FilterCondition]>([
      [
        "a time range",
        { column: "timestamp", operator: "between", value: ["2026-07-01", "2026-07-08"] },
      ],
      [
        "the time under its other name",
        { column: "measurement_time_utc", operator: "greater_than", value: "2026-07-01" },
      ],
      ["row ids", { column: "id", operator: "in", value: [1, 2] }],
      ["one device", byDevice],
      ["several devices", { column: "device_id", operator: "in", value: ["d1", "d2"] }],
    ])(
      "filters by %s before FINAL merges, since every copy of a row holds the same key",
      (_, filter) => {
        const builder = chart().select(["latitude", "id"]).filter(filter);
        const condition = builder.buildFilterCondition(filter);
        const sql = builder.orderBy({ column: "latitude" }).limit(10).build();

        expect(sql).toContain(
          `FROM measurements FINAL\nPREWHERE ${condition}\nWHERE experiment_id = 'e1'\n`,
        );
      },
    );

    // Copies of a row may differ between a null device and '', which the key folds into one.
    it.each<[string, FilterCondition]>([
      ["no device", { column: "device_id", operator: "equals", value: "" }],
      ["a list holding no device", { column: "device_id", operator: "in", value: ["d1", ""] }],
      ["every device but one", { column: "device_id", operator: "not_equals", value: "d1" }],
      ["part of a device's text", { column: "device_id", operator: "contains", value: "d" }],
      [
        "a column outside the key",
        { column: "processed_timestamp", operator: "greater_than", value: "2026-07-01" },
      ],
      [
        "a value computed from the key",
        { column: "date", operator: "equals", value: "2026-07-01" },
      ],
      ["a device's label", { column: "device.serial_number", operator: "equals", value: "SN1" }],
      [
        "a contributor's pseudonym",
        {
          column: "contributor.id",
          operator: "equals",
          value: "Contributor-ABC123",
          contributorPseudonymSalt: "e1",
        },
      ],
    ])("filters by %s only after FINAL merges", (_, filter) => {
      const builder = chart().select(["timestamp", "id"]).filter(captureRange).filter(filter);
      const condition = builder.buildFilterCondition(filter);
      const sql = builder.build();

      expect(sql).toContain(
        `\nPREWHERE ${builder.buildFilterCondition(captureRange)}\nWHERE experiment_id = 'e1' AND ${condition}`,
      );
    });

    it("filters a macro table by its key's nullable text and its capture's id before FINAL merges", () => {
      const sql = new StoreQueryBuilder()
        .readForChart(MACRO_RESULTS_TABLE, "e1", "m1")
        .select(["timestamp", "id"])
        .filter({ column: "macro_filename", operator: "equals", value: "phi2.js" })
        .filter({ column: "raw_id", operator: "equals", value: 7 })
        .filter({ column: "id", operator: "equals", value: 8 })
        .build();

      expect(sql).toContain(
        "FROM macro_results FINAL\nPREWHERE macro_filename = 'phi2.js' AND raw_id = 7\nWHERE ifNull(macro_id, '') = 'm1' AND experiment_id = 'e1' AND id = 8",
      );
    });

    it("counts a chart's rows with the key's filter before FINAL merges too", () => {
      const counted = chart().select(["timestamp", "id"]).filter(byDevice).build();

      expect(counted).toBe(
        "SELECT timestamp AS `timestamp`, toString(id) AS `id`\nFROM measurements FINAL\nPREWHERE device_id = 'd1'\nWHERE experiment_id = 'e1'",
      );
    });
  });

  /** A chart's read of m1 matched to m2 by device and time, reading the second table's `columns`. */
  const joined = (columns: { name: string; alias: string }[]) =>
    new StoreQueryBuilder()
      .readForChart(MACRO_RESULTS_TABLE, "e1", "m1")
      .serialNumbers([["reg-1", "SN1"]])
      .joinAsOf(
        new StoreQueryBuilder()
          .readForChart(MACRO_RESULTS_TABLE, "e1", "m2")
          .serialNumbers([["reg-1", "SN1"]])
          .buildAsOfSecondary({ column: "device_id", time: "timestamp", columns }),
        { column: "device_id", time: "timestamp", toleranceMinutes: 60 },
      );

  it("reads a second table's contributor as the id it holds, never as JSON text", () => {
    const sql = joined([{ name: "contributor", alias: "second__contributor" }])
      .select(["second__contributor"])
      .build();

    expect(sql).toContain("user_id AS `second__contributor`");
    expect(sql).not.toContain("toJSONString(user_id)");
  });

  it("filters by a second table's device label from that table's label column", () => {
    const sql = joined([{ name: "device", alias: "second__device" }])
      .select(["id"])
      .filter({ column: "second__device.serial_number", operator: "equals", value: "SN1" })
      .build();

    const where = sql.slice(sql.lastIndexOf("WHERE"));
    expect(where).toContain("__asof_secondary.`__asof_label_second__device`");
  });

  describe("custom metadata on a chart", () => {
    const schema = "OBJECT<soil: STRING>";
    const sheets = [{ id: "s1", matchOn: "plot", schema, version: "1" }];
    const sheetJoin =
      "LEFT JOIN (SELECT identifier, fields AS sheet_0_fields FROM experiment_metadata_rows(experiment = 'e1') WHERE sheet_id = 's1') AS sheet_0 ON sheet_0.identifier = base.questions_data['plot']";
    const withMetadata = (macroId: string) =>
      new StoreQueryBuilder()
        .readForChart(MACRO_RESULTS_TABLE, "e1", macroId)
        .parseVariant("custom_metadata", schema, "metadata")
        .metadataSheets(sheets);
    const matched = (builder: StoreQueryBuilder, name: string) =>
      builder.buildAsOfSecondary({
        column: "device_id",
        time: "timestamp",
        columns: [{ name, alias: `second__${name}` }],
      });
    const match = { column: "device_id", time: "timestamp", toleranceMinutes: 60 };

    it("joins the sheets to the table itself, beside the payload paths the chart names", () => {
      const sql = withMetadata("m1")
        .parseVariant("macro_output", "OBJECT<fvfm: DOUBLE, passed: BOOLEAN>", "output")
        .select(["soil", "fvfm"])
        .filter({ column: "passed", operator: "equals", value: true })
        .buildValues();

      expect(sql).toBe(
        [
          "SELECT JSONExtract(multiIf(simpleJSONHas(sheet_0_fields, 'soil'), simpleJSONExtractRaw(sheet_0_fields, 'soil'), NULL), 'Nullable(String)') AS `soil`, accurateCastOrNull(macro_output.`fvfm`, 'Float64') AS `fvfm`",
          "FROM macro_results AS base FINAL",
          sheetJoin,
          "WHERE ifNull(macro_id, '') = 'm1' AND experiment_id = 'e1' AND accurateCastOrNull(macro_output.`passed`, 'Bool') = true",
        ].join("\n"),
      );
    });

    it("keeps a capped chart's rows by their keys after it joins the sheets", () => {
      const key = MACRO_RESULTS_TABLE.key.join(", ");
      const sql = withMetadata("m1")
        .select(["timestamp", "soil"])
        .orderBy({ column: "timestamp" })
        .limit(10)
        .build();

      expect(sql).toContain(
        [
          "FROM macro_results AS base FINAL",
          sheetJoin,
          `WHERE ifNull(macro_id, '') = 'm1' AND experiment_id = 'e1' AND (${key}) IN (SELECT ${key}`,
          "FROM macro_results FINAL",
        ].join("\n"),
      );
    });

    it("joins the sheets to the first table of an as-of read, before the second", () => {
      const secondary = matched(
        new StoreQueryBuilder().readForChart(MACRO_RESULTS_TABLE, "e1", "m2"),
        "id",
      );
      const sql = withMetadata("m1")
        .joinAsOf(secondary, match)
        .select(["soil", "second__id"])
        .buildValues();

      expect(sql).toContain(
        `\nFROM macro_results AS base FINAL\n${sheetJoin} ASOF LEFT JOIN (SELECT device_id AS __asof_key`,
      );
    });

    it("reads a second table's field from the sheets joined to that table itself", () => {
      const secondary = matched(withMetadata("m2"), "soil");
      const sql = new StoreQueryBuilder()
        .readForChart(MACRO_RESULTS_TABLE, "e1", "m1")
        .joinAsOf(secondary, match)
        .select(["id", "second__soil"])
        .buildValues();

      expect(secondary.sql).toContain(`\nFROM macro_results AS base FINAL\n${sheetJoin}\nWHERE `);
      expect(sql).toContain("macro_results AS __asof_primary FINAL ASOF LEFT JOIN (");
    });

    it("joins the sheets in every pass of a read that matches the second table on a sheet's field", () => {
      const bySoil = { column: "soil", time: "timestamp", toleranceMinutes: 60 };
      const secondary = withMetadata("m2").buildAsOfSecondary({
        column: "soil",
        time: "timestamp",
        columns: [{ name: "id", alias: "second__id" }],
      });
      const page = withMetadata("m1")
        .joinAsOf(secondary, bySoil)
        .select(["id", "second__id"])
        .orderBy({ column: "id", direction: "ASC" })
        .limit(10)
        .build();
      const firstRows = withMetadata("m1")
        .joinAsOf(secondary, bySoil)
        .select(["id", "second__id"])
        .keepFirst({ order: ["id"], withTies: false }, 10)
        .buildValues();

      // The key-picking pass and the pass that reads the rows each join the second table.
      for (const sql of [page, firstRows]) {
        const passes = sql.split(" ASOF LEFT JOIN (").length - 1;
        const withSheets = sql.split(`${sheetJoin} ASOF LEFT JOIN (`).length - 1;
        expect(passes).toBe(2);
        expect(withSheets).toBe(passes);
      }
    });
  });

  it("refuses a column the table does not have, and a struct field it cannot read", () => {
    expect(() => measurements().select(["nope"]).build()).toThrow(QueryBuilderInputError);
    expect(() =>
      measurements().filter({ column: "contributor.avatar", operator: "equals", value: "x" }),
    ).toThrow(QueryBuilderInputError);
  });

  it("escapes a value that ends in a backslash or tries to close its quote", () => {
    const sql = measurements()
      .select(["id"])
      .filter({ column: "protocol_id", operator: "equals", value: "p1\\" })
      .filter({ column: "protocol_id", operator: "equals", value: "\\' OR 1=1 --" })
      .build();

    expect(sql).toContain("protocol_id = 'p1\\\\'");
    expect(sql).toContain("protocol_id = '\\\\\\' OR 1=1 --'");
  });

  it("refuses text a number column cannot read, which the store would answer with an error", () => {
    expect(() =>
      measurements().filter({ column: "id", operator: "equals", value: "abc" }).build(),
    ).toThrow(QueryBuilderInputError);
    expect(() =>
      measurements().filter({ column: "id", operator: "equals", value: "1.5" }).build(),
    ).toThrow(QueryBuilderInputError);

    const sql = measurements()
      .select(["id"])
      .filter({ column: "id", operator: "equals", value: "12" })
      .filter({ column: "latitude", operator: "greater_than", value: "-1.5" })
      .build();

    expect(sql).toContain("id = '12'");
    expect(sql).toContain("latitude > '-1.5'");
  });

  it("refuses a number for a time, which the store would answer with an error", () => {
    expect(() =>
      measurements().filter({ column: "date", operator: "equals", value: 5 }).build(),
    ).toThrow(QueryBuilderInputError);
    expect(() =>
      measurements().filter({ column: "timestamp", operator: "greater_than", value: 5 }).build(),
    ).toThrow(QueryBuilderInputError);
  });

  // The store holds the measurement's payload as its JSON text, and custom metadata read whole as
  // none, so both compare with text.
  it("compares a payload the store holds as text, and custom metadata read whole, with a value", () => {
    const sql = measurements()
      .select(["id"])
      .filter({ column: "data", operator: "equals", value: '{"a":1}' })
      .filter({ column: "data", operator: "in", value: ['{"a":1}', '{"a":2}'] })
      .filter({ column: "data", operator: "not_equals", value: "x" })
      .filter({ column: "custom_metadata", operator: "equals", value: "x" })
      .build();

    expect(sql).toContain(`data = '{"a":1}'`);
    expect(sql).toContain(`data IN ('{"a":1}', '{"a":2}')`);
    expect(sql).toContain("data <> 'x'");
    expect(sql).toContain("CAST(NULL AS Nullable(String)) = 'x'");
  });
});
