import { createClient } from "@clickhouse/client";
import type { ClickHouseClient } from "@clickhouse/client";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "crypto";
import { z } from "zod";

import { PAGE_BYTE_LIMIT } from "../../../experiments/core/models/experiment-data.model";
import { STORE_QUERY_TOO_LARGE } from "../../../experiments/core/ports/serving-store.port";
import type {
  StoreQuery,
  StoreQueryParams,
} from "../../../experiments/core/ports/serving-store.port";
import { emptyStore, storeSetting, testStoreAdmin } from "../../../test/store-admin";
import { storeMigrationStatements, storeRefreshedViews } from "../../../test/store-migrations";
import { STORE_READER_ACCESS, STORE_READER_PROFILE } from "../../../test/store-reader";
import { AppError, assertFailure, assertSuccess, failure, success } from "../../utils/fp-utils";
import type { Result } from "../../utils/fp-utils";
import { buildFilterCondition } from "../databricks/services/query-builder/expressions/filter";
import type { FilterCondition } from "../databricks/services/query-builder/query-builder.types";
import { VariantSchema } from "../databricks/services/query-builder/schema/variant-schema";
import { ServingStoreClientService } from "./services/client/client.service";
import type { StoreResult } from "./services/client/client.service";
import { ServingStoreConfigService } from "./services/config/config.service";
import { StoreQueryBuilder } from "./services/query-builder/store-query-builder";
import {
  MACRO_RESULTS_TABLE,
  MEASUREMENTS_TABLE,
  StoreTables,
  UPLOADS_TABLE,
} from "./services/query-builder/store-tables";
import { EXPERIMENT_SETTING, ServingStoreAdapter } from "./serving-store.adapter";

/** The macro table's columns as a store table's schema revision takes them. */
const MACRO_COLUMNS = MACRO_RESULTS_TABLE.columns
  .map(({ name, type }) => `${name} ${type}`)
  .join(", ");

describe("ServingStoreAdapter", () => {
  let client: ServingStoreClientService;
  let adapter: ServingStoreAdapter;

  beforeEach(() => {
    client = new ServingStoreClientService(new ServingStoreConfigService(new ConfigService({})));
    adapter = new ServingStoreAdapter(client);
  });

  /** The store sends these rows, one at a time, for as long as the reader takes them; `handed`
   *  counts the rows it handed over. */
  function storeSends(rows: unknown[][]) {
    const sent = { handed: 0 };
    vi.spyOn(client, "stream").mockImplementation((_sql, _settings, take) => {
      const isComplete = rows.every((row) => {
        sent.handed += 1;
        return take(row);
      });
      return Promise.resolve(success({ complete: isComplete }));
    });
    return sent;
  }

  it("is not configured without a store", () => {
    expect(adapter.isConfigured()).toBe(false);
  });

  it("lists each table with its count, newest row and content revision, merging the schemas of its batches", async () => {
    const query = vi
      .spyOn(client, "query")
      .mockResolvedValueOnce(
        success({
          rows: [
            ["static", "raw_data", null, 3, "2026-09-14 17:06:42.965000", "4761194200204079042"],
            ["macro", "m1", null, "2", null, "12"],
            ["upload", "t1", "plots", 1, "2026-09-01 10:00:00.000000", null],
          ],
        }),
      )
      .mockResolvedValueOnce(
        success({
          rows: [
            ["macro", "m1", "macro_output", "OBJECT<a: BIGINT>"],
            ["macro", "m1", "macro_output", "OBJECT<a: DOUBLE, b: STRING>"],
            ["static", "raw_data", "questions_data", "OBJECT<plot: STRING>"],
            ["upload", "t1", "uploaded_data", "OBJECT<h: DOUBLE>"],
          ],
        }),
      );

    const result = await adapter.getExperimentTableMetadata("e1");

    assertSuccess(result);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toContain("FROM experiment_measurements(experiment = 'e1')");
    expect(query.mock.calls[0][0]).toContain("sum(cityHash64(_commit_version, arrived_at))");
    expect(query.mock.calls[1][0]).toContain("FROM experiment_payload_schemas(experiment = 'e1')");
    const macroSchema = "OBJECT<a: DOUBLE, b: STRING>";
    expect(result.value).toEqual([
      expect.objectContaining({
        identifier: "raw_data",
        tableType: "static",
        rowCount: 3,
        latestRowAt: "2026-09-14T17:06:42.965Z",
        contentRevision: "4761194200204079042",
        questionsSchema: "OBJECT<plot: STRING>",
        macroSchema: null,
      }),
      expect.objectContaining({
        identifier: "m1",
        tableType: "macro",
        rowCount: 2,
        latestRowAt: null,
        macroSchema,
        questionsSchema: null,
        schemaRevision: createHash("md5")
          .update(`${macroSchema}||||${MACRO_COLUMNS}`)
          .digest("hex"),
      }),
      expect.objectContaining({
        identifier: "t1",
        tableType: "upload",
        displayName: "plots",
        contentRevision: null,
        uploadSchema: "OBJECT<h: DOUBLE>",
      }),
    ]);
  });

  it("moves a table's schema revision when the columns the store reads for it change", async () => {
    const tables = success({ rows: [["static", "raw_data", null, 3, null, "1"]] });
    const schemas = success({
      rows: [["static", "raw_data", "questions_data", "OBJECT<plot: STRING>"]],
    });
    vi.spyOn(client, "query")
      .mockResolvedValueOnce(tables)
      .mockResolvedValueOnce(schemas)
      .mockResolvedValueOnce(tables)
      .mockResolvedValueOnce(schemas);

    const listed = await adapter.getExperimentTableMetadata("e1");
    // The list a backend deployed before the workbook version reads.
    vi.spyOn(StoreTables, "of").mockReturnValue({
      ...MEASUREMENTS_TABLE,
      columns: MEASUREMENTS_TABLE.columns.filter(({ name }) => name !== "workbook_version_id"),
    });
    const listedBefore = await adapter.getExperimentTableMetadata("e1");

    assertSuccess(listed);
    assertSuccess(listedBefore);
    const revision = listed.value.at(0)?.schemaRevision;
    expect(revision).toEqual(expect.any(String));
    expect(listedBefore.value.at(0)?.questionsSchema).toBe("OBJECT<plot: STRING>");
    expect(listedBefore.value.at(0)?.schemaRevision).not.toBe(revision);
  });

  it("lists an experiment's metadata sheets oldest first, for the tables whose rows take them", async () => {
    const query = vi.spyOn(client, "query").mockResolvedValue(
      success({
        rows: [
          ["s1", "plot", "OBJECT<area: DECIMAL(4,2)>", "3"],
          ["s2", "column:device_id", null, "5"],
        ],
      }),
    );

    const sheets = await adapter.getMetadataSheets("e1");

    assertSuccess(sheets);
    expect(sheets.value).toEqual([
      { id: "s1", matchOn: "plot", schema: "OBJECT<area: DECIMAL(4,2)>", version: "3" },
      { id: "s2", matchOn: "column:device_id", schema: null, version: "5" },
    ]);
    expect(query.mock.calls[0][0]).toContain(
      "FROM experiment_metadata_sheets(experiment = 'e1') ORDER BY sheet_created_at, sheet_id",
    );
    expect(adapter.takesCustomMetadata("upload", "t1")).toBe(false);
    expect(adapter.takesCustomMetadata("macro", "m1")).toBe(true);
  });

  it("sends an experiment's change mark inside a deadline with its signal, and its listing and sheets, which pages share, without", async () => {
    const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));
    const stream = vi.spyOn(client, "stream").mockResolvedValue(success({ complete: true }));
    const deadline = new AbortController();

    await adapter.readUntil(deadline.signal, async () => {
      await adapter.getExperimentChangeMark(EXPERIMENT, null);
      await adapter.getExperimentTableMetadata(EXPERIMENT);
      await adapter.getMetadataSheets(EXPERIMENT);
    });
    await adapter.getExperimentChangeMark(EXPERIMENT, null);
    await adapter.getMetadataSheets(EXPERIMENT);

    expect(stream.mock.calls.map((call) => call[3])).toEqual([deadline.signal, undefined]);
    expect(query.mock.calls.map((call) => call[2])).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("passes on a failed listing", async () => {
    vi.spyOn(client, "query").mockResolvedValue(failure(AppError.internal("store down")));

    const result = await adapter.getExperimentTableMetadata("e1");

    assertFailure(result);
    expect(result.error.message).toBe("store down");
  });

  it("passes on a failed read of a table's newest row time", async () => {
    vi.spyOn(client, "query").mockResolvedValue(failure(AppError.internal("store down")));

    const result = await adapter.getExperimentTableLatestRowAt("e1", "static", "raw_data");

    assertFailure(result);
    expect(result.error.message).toBe("store down");
  });

  it("names and types a table's columns as the warehouse's view does", () => {
    const result = adapter.getExperimentTableColumns("upload", "t1");

    assertSuccess(result);
    expect(result.value.map(({ name }) => name)).toEqual([
      "id",
      "experiment_id",
      "upload_table_id",
      "upload_table_name",
      "upload_id",
      "uploaded_at",
      "uploaded_data",
      "contributor",
      "annotations",
      "custom_metadata",
    ]);
  });

  it("types a macro table's id as the warehouse's view casts it", async () => {
    const columns = adapter.getExperimentTableColumns("macro", "m1");
    assertSuccess(columns);
    const id = columns.value.filter(({ name }) => name === "id");
    storeSends([["12"]]);

    const result = await adapter.executeQuery({ sql: "SELECT id", columns: id });

    assertSuccess(result);
    expect(result.value.columns).toEqual([
      { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
    ]);
  });

  it("holds no device table", () => {
    assertFailure(adapter.getExperimentTableColumns("static", "device"));
    assertFailure(
      adapter.buildExperimentQuery({
        tableName: "device",
        tableType: "static",
        experimentId: "e1",
      }),
    );
  });

  it.each([
    ["a column it does not have", "nope", 1],
    ["text that is no number for a number column", "id", "abc"],
  ])("answers %s as a bad request", (_, column, value) => {
    const result = adapter.buildExperimentQuery({
      tableName: "raw_data",
      tableType: "static",
      experimentId: "e1",
      filters: [{ column, operator: "equals", value }],
    });

    assertFailure(result);
    expect(result.error.code).toBe("INVALID_QUERY_INPUT");
  });

  it("writes rows as the warehouse writes its cells and leaves ids for the backend to fill", async () => {
    storeSends([
      ["1", "2026-09-14 16:56:31.972123", 3, "u1", '{"x":1}'],
      ["2", null, null, null, null],
    ]);

    const result = await adapter.executeQuery({
      sql: "SELECT …",
      columns: [
        { name: "id", type: "BIGINT" },
        { name: "timestamp", type: "TIMESTAMP" },
        { name: "latitude", type: "DOUBLE" },
        {
          name: "contributor",
          type: "STRUCT<id: STRING, name: STRING, avatar: STRING>",
          idOf: "contributor",
        },
        { name: "nested", type: "STRUCT<x: DOUBLE>" },
      ],
    });

    assertSuccess(result);
    expect(result.value.columns.map(({ type_name }) => type_name)).toEqual([
      "LONG",
      "TIMESTAMP",
      "DOUBLE",
      "STRUCT",
      "STRUCT",
    ]);
    expect(result.value.rows).toEqual([
      ["1", "2026-09-14T16:56:31.972Z", "3.0", "u1", '{"x":"1.0"}'],
      ["2", null, null, null, null],
    ]);
    expect(result.value).toMatchObject({ totalRows: 2, truncated: false });
  });

  it("writes each payload field's cell from the text the first of its columns carries", async () => {
    storeSends([['{"PAR":1.0E-7,"vH+":null}', null]]);

    const result = await adapter.executeQuery({
      sql: "SELECT …",
      columns: [
        { name: "vH+", type: "VARIANT", text: { column: "macro_output_text", key: "vH+" } },
        { name: "PAR", type: "DOUBLE", text: { column: "macro_output_text", key: "PAR" } },
      ],
    });

    assertSuccess(result);
    expect(result.value.rows).toEqual([["null", "1.0E-7"]]);
  });

  it("stops before the row that takes a read past the page limit and marks it truncated", async () => {
    const sent = storeSends([["a"], ["x".repeat(PAGE_BYTE_LIMIT)], ["c"]]);

    const result = await adapter.executeQuery({
      sql: "SELECT …",
      columns: [{ name: "device_name", type: "STRING" }],
    });

    assertSuccess(result);
    expect(result.value.rows).toEqual([["a"]]);
    expect(result.value.truncated).toBe(true);
    expect(sent.handed).toBe(2);
  });

  it("takes a counted read's total from the cell past its columns, even where its first row passes the page limit", async () => {
    const counted = {
      sql: "SELECT …",
      columns: [{ name: "device_name", type: "STRING" }],
      carriesTotal: true,
    };

    storeSends([
      ["a", 2],
      ["b", 2],
    ]);
    const whole = await adapter.executeQuery(counted);
    storeSends([
      ["x".repeat(PAGE_BYTE_LIMIT), 5],
      ["b", 5],
    ]);
    const cut = await adapter.executeQuery(counted);

    assertSuccess(whole);
    assertSuccess(cut);
    expect(whole.value).toMatchObject({ rows: [["a"], ["b"]], totalRows: 2, truncated: false });
    expect(cut.value).toMatchObject({ rows: [], totalRows: 5, truncated: true });
  });

  it("gives a counted read that returns no row a total of 0", async () => {
    storeSends([]);

    const empty = await adapter.executeQuery({
      sql: "SELECT …",
      columns: [{ name: "device_name", type: "STRING" }],
      carriesTotal: true,
    });

    assertSuccess(empty);
    expect(empty.value).toMatchObject({ rows: [], totalRows: 0, truncated: false });
  });

  it.each([
    ["page", { columns: ["id"] }],
    [
      "chart",
      {
        isChartRead: true,
        aggregation: { functions: [{ column: "*", function: "count" as const }] },
      },
    ],
  ])(
    "refuses a flagged %s whose ids would pass the store's query size, before it reaches the store",
    (_, read: Partial<StoreQueryParams>) => {
      const flaggedRead = (rows: number) =>
        adapter.buildExperimentQuery({
          tableName: "raw_data",
          tableType: "static",
          experimentId: "e1",
          ...read,
          flagged: {
            kind: "only",
            addedRowIds: Array.from({ length: rows }, (_, index) => `${"r".repeat(58)}${index}`),
          },
        });

      assertSuccess(flaggedRead(1_000));
      const refused = flaggedRead(20_000);
      assertFailure(refused);
      expect(refused.error.code).toBe("FLAGGED_READ_TOO_LARGE");
    },
  );

  it("fails a chart past the store's query size with the code its reader takes to the warehouse", () => {
    const devices = Array.from({ length: 20_000 }, (_, index): [string, string] => [
      `${"c".repeat(40)}${index}`,
      `serial-${index}`,
    ]);
    const byDevice = (registered: number) =>
      adapter.buildExperimentQuery({
        tableName: "raw_data",
        tableType: "static",
        experimentId: "e1",
        isChartRead: true,
        aggregation: {
          groupBy: [{ column: "device" }],
          functions: [{ column: "*", function: "count" }],
        },
        deviceSerials: devices.slice(0, registered),
      });

    assertSuccess(byDevice(1_000));
    const refused = byDevice(20_000);
    assertFailure(refused);
    expect(refused.error.code).toBe(STORE_QUERY_TOO_LARGE);
  });

  it.each([
    ["page", { limit: 10, offset: 0 }],
    ["distinct read", { distinct: true, limit: 11 }],
  ])(
    "refuses a %s whose statement would pass the store's query size, before it reaches the store",
    (_, read: Partial<StoreQueryParams>) => {
      const containing = (length: number) =>
        adapter.buildExperimentQuery({
          tableName: "raw_data",
          tableType: "static",
          experimentId: "e1",
          columns: ["device_name"],
          ordering: { column: "device_name", direction: "ASC" },
          ...read,
          filters: [{ column: "device_name", operator: "contains", value: "x".repeat(length) }],
        });

      assertSuccess(containing(1_000));
      const refused = containing(1_100_000);
      assertFailure(refused);
      expect(refused.error).toMatchObject({
        code: "INVALID_QUERY_INPUT",
        statusCode: 400,
        message: "The read's statement passes the store's limit on a query's size",
      });
    },
  );

  it("refuses a read of device labels whose own statement would pass the store's query size, though its count fits", async () => {
    const stream = vi.spyOn(client, "stream").mockResolvedValue(success({ complete: true }));
    const containing = (length: number) =>
      adapter.buildExperimentQuery({
        tableName: "raw_data",
        tableType: "static",
        experimentId: "e1",
        columns: ["device.serial_number"],
        filters: [{ column: "device_name", operator: "contains", value: "x".repeat(length) }],
      });
    const empty = containing(0);
    assertSuccess(empty);
    const counted = `${adapter.countQuery(empty.value).sql} \nFORMAT JSONCompactEachRow`;

    const fitting = containing(1_048_576 - Buffer.byteLength(counted));
    assertSuccess(fitting);
    const refused = await adapter.executeQuery(adapter.deviceLabelsQuery(fitting.value, 11, 0));

    assertFailure(refused);
    expect(refused.error).toMatchObject({
      code: "INVALID_QUERY_INPUT",
      statusCode: 400,
      message: "The read's statement passes the store's limit on a query's size",
    });
    expect(stream).not.toHaveBeenCalled();
  });

  it("sends the experiment setting with every read of a table and never with a read of views alone", async () => {
    const stream = vi.spyOn(client, "stream").mockResolvedValue(success({ complete: true }));
    const read: StoreQueryParams = {
      tableName: "raw_data",
      tableType: "static",
      experimentId: "e1",
    };
    const page = adapter.buildExperimentQuery({ ...read, limit: 10 });
    const chart = adapter.buildExperimentQuery({ ...read, isChartRead: true });
    const joinedPage = adapter.buildExperimentQuery({
      ...read,
      limit: 10,
      join: {
        matchColumn: "device_id",
        toleranceMinutes: 60,
        secondary: { tableName: "m2", tableType: "macro" },
        primaryColumns: ["id", "device_id", "timestamp"],
        secondaryColumns: [{ name: "id", alias: "matched_id" }],
        primaryTimeColumn: "timestamp",
        primaryTimeType: "TIMESTAMP",
        secondaryTimeColumn: "timestamp",
        secondaryTimeType: "TIMESTAMP",
      },
    });
    assertSuccess(page);
    assertSuccess(chart);
    assertSuccess(joinedPage);

    await adapter.executeQuery(page.value);
    await adapter.executeQuery(adapter.countQuery(page.value));
    await adapter.executeQuery(chart.value);
    await adapter.executeQuery(joinedPage.value);
    await adapter.executeQuery(adapter.countQuery(joinedPage.value));

    const [pageCall, countCall, chartCall, joinedCall, joinedCountCall] = stream.mock.calls;
    expect(pageCall[0]).not.toContain(EXPERIMENT_SETTING);
    expect(pageCall[1]).toEqual({});
    expect(countCall[1]).toEqual({});
    expect(chartCall[1]).toEqual({ [EXPERIMENT_SETTING]: "e1" });
    expect(joinedCall[0]).toContain("macro_results FINAL");
    expect(joinedCall[1]).toEqual({ [EXPERIMENT_SETTING]: "e1" });
    expect(joinedCountCall[1]).toEqual({ [EXPERIMENT_SETTING]: "e1" });
  });

  it("sends the experiment setting with a page's read of a path into a payload and its count", async () => {
    const stream = vi.spyOn(client, "stream").mockResolvedValue(success({ complete: true }));
    const read: StoreQueryParams = {
      tableName: "m1",
      tableType: "macro",
      experimentId: "e1",
      variants: [{ columnName: "macro_output", schema: "OBJECT<w: DOUBLE>", suffix: "output" }],
    };
    const reads: StoreQueryParams[] = [
      { ...read, columns: ["w"], distinct: true, ordering: { column: "w" }, limit: 11 },
      { ...read, ordering: { column: "w" }, limit: 10 },
      { ...read, filters: [{ column: "w", operator: "greater_than", value: 1 }] },
    ];

    for (const params of reads) {
      const query = adapter.buildExperimentQuery(params);
      assertSuccess(query);
      await adapter.executeQuery(query.value);
      await adapter.executeQuery(adapter.countQuery(query.value));
    }

    expect(stream).toHaveBeenCalledTimes(6);
    for (const [sql, settings] of stream.mock.calls) {
      expect(sql).toContain("FROM macro_results FINAL");
      expect(sql).not.toContain("experiment_macro_results");
      expect(settings).toEqual({ [EXPERIMENT_SETTING]: "e1" });
    }
  });

  it("sends the experiment as the setting the module's row policies read", () => {
    expect(STORE_READER_ACCESS.rowFilter).toBe(
      `experiment_id = getSetting('${EXPERIMENT_SETTING}')`,
    );
  });

  it("sends the second table only the columns the read names", () => {
    const query = adapter.buildExperimentQuery({
      tableName: "m1",
      tableType: "macro",
      experimentId: "e1",
      columns: ["id", "w"],
      isChartRead: true,
      join: {
        matchColumn: "device_id",
        toleranceMinutes: 60,
        secondary: {
          tableName: "m2",
          tableType: "macro",
          variants: [{ columnName: "macro_output", schema: "OBJECT<w: DOUBLE>", suffix: "output" }],
        },
        primaryColumns: ["id", "device_id", "timestamp"],
        secondaryColumns: [
          { name: "contributor", alias: "second__contributor" },
          { name: "device", alias: "second__device" },
          { name: "w", alias: "w" },
        ],
        primaryTimeColumn: "timestamp",
        primaryTimeType: "TIMESTAMP",
        secondaryTimeColumn: "timestamp",
        secondaryTimeType: "TIMESTAMP",
      },
    });

    assertSuccess(query);
    expect(query.value.sql).not.toContain("second__contributor");
    expect(query.value.sql).not.toContain("second__device");
  });

  it("sorts a payload read whole by its typed value, never its JSON", () => {
    const query = adapter.buildExperimentQuery({
      tableName: "mac3",
      tableType: "macro",
      experimentId: "e1",
      variants: [{ columnName: "macro_output", schema: "DOUBLE", suffix: "output" }],
      ordering: { column: "macro_output", direction: "ASC" },
      limit: 10,
    });

    assertSuccess(query);
    expect(query.value.sql).toContain("ORDER BY isNaN(");
    expect(query.value.sql).not.toMatch(/isNaN\(macro_output\)|ORDER BY macro_output /);
  });

  it("counts a read as text", () => {
    const count = adapter.countQuery({ sql: "SELECT 1", columns: [] });

    expect(count).toEqual({
      sql: "SELECT toString(count()) AS total FROM (SELECT 1) AS sub",
      columns: [{ name: "total", type: "BIGINT" }],
    });
  });

  it("lists an experiment's contributor and client ids from their views", async () => {
    const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [["u1"], ["u2"]] }));

    const contributors = await adapter.getExperimentIds("e1", "contributor");
    await adapter.getExperimentIds("e1", "device");

    assertSuccess(contributors);
    expect(contributors.value).toEqual(["u1", "u2"]);
    expect(query.mock.calls[0][0]).toBe(
      "SELECT user_id FROM experiment_contributor_ids(experiment = 'e1')",
    );
    expect(query.mock.calls[1][0]).toBe(
      "SELECT client_id FROM experiment_client_ids(experiment = 'e1')",
    );
  });

  describe("a device's reads", () => {
    const from = "2026-10-19T00:00:00.000Z";
    const to = "2026-10-19T23:59:59Z";
    const EXPERIMENTS = ["e1", "it's-e2"];

    it("reads only through the device views, naming the one device quoted", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));
      const thing = "it's-1";

      await adapter.getDeviceLastActivity(thing, EXPERIMENTS);
      await adapter.getDeviceExperimentIds(thing, { from, to });
      await adapter.getDeviceLifecycleEvents(thing, from, to, 1001);
      await adapter.getDeviceThroughput(thing, EXPERIMENTS, from, to, "hour");
      await adapter.getDeviceBatterySeries(thing, EXPERIMENTS, from, to, "day");
      await adapter.getDevicePayloadBreakdown(thing, EXPERIMENTS, from, to);
      await adapter.getDeviceMacroBreakdown(thing, EXPERIMENTS, from, to);
      await adapter.getDeviceFirmwareHistory(thing, EXPERIMENTS, from, to, "hour");
      await adapter.getDeviceRecentMeasurements(thing, EXPERIMENTS, from, to, 50);

      const statements = query.mock.calls.map(([sql]) => sql);
      const views = statements.map((sql) => /FROM (\w+)\(/.exec(sql)?.[1]);
      expect(views).toEqual([
        "device_last_activity",
        "device_experiment_ids",
        "device_lifecycle_events",
        "device_measurements",
        "device_measurements",
        "device_measurements",
        "device_measurements",
        "device_measurements",
        "device_newest_measurements",
      ]);
      for (const sql of statements.slice(0, -1)) {
        expect(sql).toContain("(devices = ['it\\'s-1']");
      }
      expect(statements.at(-1)).toContain("device = 'it\\'s-1'");
      expect(statements.at(-1)).toContain("rows = 50");
    });

    it("reads a device's rows only in the experiments it is given, before grouping or the newest rows' cut", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));
      const experiments = "['e1', 'it\\'s-e2']";
      const scope = `has(CAST(${experiments} AS Array(String)), experiment_id)`;

      await adapter.getDeviceThroughput("thing-1", EXPERIMENTS, from, to, "hour");
      await adapter.getDeviceBatterySeries("thing-1", EXPERIMENTS, from, to, "day");
      await adapter.getDevicePayloadBreakdown("thing-1", EXPERIMENTS, from, to);
      await adapter.getDeviceMacroBreakdown("thing-1", EXPERIMENTS, from, to);
      await adapter.getDeviceFirmwareHistory("thing-1", EXPERIMENTS, from, to, "hour");
      await adapter.getDeviceRecentMeasurements("thing-1", EXPERIMENTS, from, to, 50);

      const statements = query.mock.calls.map(([sql]) => sql);
      for (const sql of statements.slice(0, -1)) {
        expect(sql).toContain(`AND ${scope}`);
        expect(sql.indexOf(scope)).toBeLessThan(sql.indexOf("GROUP BY"));
      }
      expect(statements.at(-1)).toContain(`experiments = ${experiments},`);
    });

    it("reads no experiment's rows when given none", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));

      await adapter.getDeviceThroughput("thing-1", [], from, to, "day");
      await adapter.getDeviceRecentMeasurements("thing-1", [], from, to, 50);

      expect(query.mock.calls[0][0]).toContain("has(CAST([] AS Array(String)), experiment_id)");
      expect(query.mock.calls[1][0]).toContain("experiments = [],");
    });

    it("lists the experiments the device's rows in the window claim", async () => {
      const query = vi
        .spyOn(client, "query")
        .mockResolvedValue(success({ rows: [["e1"], ["e2"]] }));

      const result = await adapter.getDeviceExperimentIds("thing-1", { from, to });

      assertSuccess(result);
      expect(result.value).toEqual(["e1", "e2"]);
      expect(query.mock.calls[0][0]).toContain(
        `device_experiment_ids(devices = ['thing-1'], from = parseDateTime64BestEffort('${from}', 6, 'UTC'), to = parseDateTime64BestEffort('${to}', 6, 'UTC'))`,
      );
    });

    it("lists the experiments every row of the device claims when given no window", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));

      await adapter.getDeviceExperimentIds("thing-1");

      expect(query.mock.calls[0][0]).toContain(
        "from = parseDateTime64BestEffort('1900-01-01T00:00:00Z', 6, 'UTC'), to = parseDateTime64BestEffort('2299-12-31T23:59:59.999999Z', 6, 'UTC')",
      );
    });

    it("dates a device's last data only by the experiments it is given", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));

      await adapter.getDeviceLastActivity("thing-1", EXPERIMENTS);

      expect(query.mock.calls[0][0]).toContain(
        "device_last_activity(devices = ['thing-1'], experiments = ['e1', 'it\\'s-e2'])",
      );
    });

    describe("whether device events are loaded", () => {
      beforeEach(() => {
        vi.useFakeTimers({ now: new Date("2026-10-21T12:00:00Z"), toFake: ["Date"] });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it("asks the store once a minute once it has answered", async () => {
        const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [[1]] }));

        const first = await adapter.hasDeviceEventsLoaded();
        vi.setSystemTime(new Date("2026-10-21T12:00:59Z"));
        const withinTheMinute = await adapter.hasDeviceEventsLoaded();
        vi.setSystemTime(new Date("2026-10-21T12:01:01Z"));
        const afterIt = await adapter.hasDeviceEventsLoaded();

        for (const result of [first, withinTheMinute, afterIt]) {
          assertSuccess(result);
          expect(result.value).toBe(true);
        }
        expect(query.mock.calls.map(([sql]) => sql)).toEqual([
          "SELECT reloaded FROM device_events_reloaded",
          "SELECT reloaded FROM device_events_reloaded",
        ]);
      });

      it("reads them as not loaded while the view returns no row", async () => {
        vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));

        const result = await adapter.hasDeviceEventsLoaded();

        assertSuccess(result);
        expect(result.value).toBe(false);
      });

      it("keeps nothing from a failed check, so the next request asks again", async () => {
        const query = vi
          .spyOn(client, "query")
          .mockResolvedValueOnce(failure(AppError.internal("store timed out")))
          .mockResolvedValueOnce(success({ rows: [[1]] }));

        const failed = await adapter.hasDeviceEventsLoaded();
        const next = await adapter.hasDeviceEventsLoaded();

        assertFailure(failed);
        assertSuccess(next);
        expect(next.value).toBe(true);
        expect(query).toHaveBeenCalledTimes(2);
      });

      it.each([
        { finishing: "the earlier one last", isEarlierFirst: false },
        { finishing: "the earlier one first", isEarlierFirst: true },
      ])(
        "keeps the answer of the check asked last when two asked in the same millisecond finish $finishing",
        async ({ isEarlierFirst }) => {
          // Two requests' checks across a reload, on a clock that does not move: the earlier one
          // read the store before the reload, the later one after it.
          let answerEarlier: (read: Result<StoreResult>) => void = () => undefined;
          let answerLater: (read: Result<StoreResult>) => void = () => undefined;
          const query = vi
            .spyOn(client, "query")
            .mockReturnValueOnce(
              new Promise<Result<StoreResult>>((resolve) => {
                answerEarlier = resolve;
              }),
            )
            .mockReturnValueOnce(
              new Promise<Result<StoreResult>>((resolve) => {
                answerLater = resolve;
              }),
            );
          const earlier = adapter.hasDeviceEventsLoaded();
          const later = adapter.hasDeviceEventsLoaded();
          const finishEarlier = () => {
            answerEarlier(success({ rows: [] }));
            return earlier;
          };
          const finishLater = () => {
            answerLater(success({ rows: [[1]] }));
            return later;
          };
          const [first, second] = isEarlierFirst
            ? [finishEarlier, finishLater]
            : [finishLater, finishEarlier];

          await first();
          await second();
          const next = await adapter.hasDeviceEventsLoaded();

          assertSuccess(next);
          expect(next.value).toBe(true);
          expect(query).toHaveBeenCalledTimes(2);
        },
      );
    });

    it("sends every device read inside a request's deadline with that request's signal", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));
      const deadline = new AbortController();

      await adapter.readUntil(deadline.signal, async () => {
        await adapter.hasDeviceEventsLoaded();
        await adapter.getDeviceExperimentIds("thing-1");
        await adapter.getDeviceLastActivity("thing-1", EXPERIMENTS);
      });
      await adapter.getDeviceExperimentIds("thing-1");

      expect(query.mock.calls.map((call) => call[2])).toEqual([
        deadline.signal,
        deadline.signal,
        deadline.signal,
        undefined,
      ]);
    });

    it("bounds each read by the window, parsed as UTC", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));

      await adapter.getDeviceThroughput("thing-1", EXPERIMENTS, from, to, "hour");

      expect(query.mock.calls[0][0]).toContain(
        "timestamp BETWEEN parseDateTime64BestEffort('2026-10-19T00:00:00.000Z', 6, 'UTC') AND parseDateTime64BestEffort('2026-10-19T23:59:59Z', 6, 'UTC')",
      );
    });

    it("writes the store's times, counts and missing values as the warehouse's reads do", async () => {
      vi.spyOn(client, "query")
        .mockResolvedValueOnce(success({ rows: [["2026-10-19 10:00:00", "e1", 12]] }))
        .mockResolvedValueOnce(
          success({
            rows: [
              [
                "2026-10-19 13:30:00.000000",
                "e2",
                null,
                null,
                "2.1",
                "nan",
                52.3,
                5.3,
                '{"par":150,"phi2":null}',
              ],
            ],
          }),
        );

      const throughput = await adapter.getDeviceThroughput(
        "thing-1",
        EXPERIMENTS,
        from,
        to,
        "hour",
      );
      const measurements = await adapter.getDeviceRecentMeasurements(
        "thing-1",
        EXPERIMENTS,
        from,
        to,
        50,
      );

      assertSuccess(throughput);
      assertSuccess(measurements);
      expect(throughput.value).toEqual([
        { bucketStart: "2026-10-19T10:00:00.000Z", experimentId: "e1", count: 12 },
      ]);
      expect(measurements.value).toEqual([
        {
          timestamp: "2026-10-19T13:30:00.000Z",
          experimentId: "e2",
          protocolId: null,
          workbookVersionId: null,
          deviceVersion: "2.1",
          battery: null,
          latitude: 52.3,
          longitude: 5.3,
          sample: '{"par":150,"phi2":null}',
        },
      ]);
    });

    it("answers a device without rows as one with no last data", async () => {
      vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));

      const result = await adapter.getDeviceLastActivity("thing-1", EXPERIMENTS);

      assertSuccess(result);
      expect(result.value).toEqual({ lastDataAt: null });
    });

    it("passes on a failed read", async () => {
      vi.spyOn(client, "query").mockResolvedValue(failure(AppError.internal("store down")));

      const result = await adapter.getDeviceFirmwareHistory(
        "thing-1",
        EXPERIMENTS,
        from,
        to,
        "day",
      );

      assertFailure(result);
      expect(result.error.message).toBe("store down");
    });
  });

  describe("platform metrics", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    function storeQuery() {
      return vi.spyOn(client, "query").mockResolvedValue(success({ rows: [] }));
    }

    it("reads the newest days of the daily view and gives them oldest first", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(
        success({
          rows: [
            ["2026-08-28", 120, 1000, 2400],
            ["2026-08-27", 80, 880, 1600],
          ],
        }),
      );

      const result = await adapter.getPublicDailyActivity(366);

      assertSuccess(result);
      expect(result.value.map(({ date }) => date)).toEqual(["2026-08-27", "2026-08-28"]);
      expect(query.mock.calls[0][0]).toBe(
        "SELECT date, measurements, cumulative_measurements, volume_bytes FROM metrics_daily_activity ORDER BY date DESC LIMIT 366",
      );
    });

    it("bounds the experiment and resource days as the warehouse reads do, today included", async () => {
      vi.useFakeTimers({ now: new Date("2026-08-28T12:00:00Z"), toFake: ["Date"] });
      const query = storeQuery();

      await adapter.getScopedDailyActivity(60);
      await adapter.getResourceDailyActivity("workbook_version", 30);

      expect(query.mock.calls[0][0]).toBe(
        "SELECT date, experiment_id, measurements FROM metrics_daily_activity_by_experiment WHERE date BETWEEN '2026-06-30' AND '2026-08-28' ORDER BY date ASC",
      );
      expect(query.mock.calls[1][0]).toBe(
        "SELECT date, resource_type, resource_id, measurements FROM metrics_daily_activity_by_resource WHERE resource_type = 'workbook_version' AND date BETWEEN '2026-07-30' AND '2026-08-28' ORDER BY date ASC",
      );
    });

    it("reads the whole category, which the rows' order cannot decide a tie in", async () => {
      const query = vi.spyOn(client, "query").mockResolvedValue(
        success({
          rows: [
            ["", "", 0, "nan"],
            ["humidity", "Relative humidity", 12, 55],
          ],
        }),
      );

      const result = await adapter.getTopParameter("sensor");

      assertSuccess(result);
      expect(result.value?.name).toBe("humidity");
      expect(query.mock.calls[0][0]).toBe(
        "SELECT parameter, label, observations, median_value FROM metrics_parameter_stats WHERE category = 'sensor'",
      );
    });

    it("reads a refreshed category where no parameter qualified as no parameter", async () => {
      vi.spyOn(client, "query").mockResolvedValue(success({ rows: [["", "", 0, "nan"]] }));

      const result = await adapter.getTopParameter("derived");

      assertSuccess(result);
      expect(result.value).toBeNull();
    });

    it("fails a category the view has not refreshed yet, rather than reading it as none", async () => {
      storeQuery();

      const result = await adapter.getTopParameter("derived");

      assertFailure(result);
    });

    it("reads a client without an id as no client", async () => {
      vi.spyOn(client, "query").mockResolvedValue(
        success({
          rows: [
            ["thing-1", 500],
            [null, 15],
          ],
        }),
      );

      const result = await adapter.getClientTotals();

      assertSuccess(result);
      expect(result.value).toEqual([
        { clientId: "thing-1", measurements: 500 },
        { clientId: null, measurements: 15 },
      ]);
    });

    it("leaves out a client whose total is no number, rather than counting it as NaN", async () => {
      vi.spyOn(client, "query").mockResolvedValue(
        success({
          rows: [
            ["thing-1", "500"],
            ["thing-2", "nan"],
            ["thing-3", null],
          ],
        }),
      );
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);

      const result = await adapter.getClientTotals();

      assertSuccess(result);
      expect(result.value).toEqual([{ clientId: "thing-1", measurements: 500 }]);
      expect(warn).toHaveBeenCalledWith({
        msg: "Skipped malformed metrics rows",
        operation: "readMetricsView",
        view: "metrics_client_totals",
        dropped: 2,
      });
    });

    it("passes a failed read through", async () => {
      vi.spyOn(client, "query").mockResolvedValue(
        failure(AppError.internal("The serving store could not answer the read")),
      );

      assertFailure(await adapter.getPoolFacts());
      assertFailure(await adapter.getClientTotals());
    });
  });
});

// The test store `pnpm test` starts and migrates. These specs seed and empty it as its admin, and
// read it as the reader the backend reads as, with the grants and profile production's has.
const STORE_URL = storeSetting("SERVING_STORE_URL");
const READER_USER = storeSetting("SERVING_STORE_USERNAME");
const READER_PASSWORD = storeSetting("SERVING_STORE_PASSWORD");

const EXPERIMENT = "e1";
const ADA = "0b5c5c9e-5f7a-4d0e-9a51-6b0e3c3a1f01";
const BEN = "0b5c5c9e-5f7a-4d0e-9a51-6b0e3c3a1f02";

const MEASUREMENTS = [
  {
    experiment_id: EXPERIMENT,
    id: 1,
    device_id: "d1",
    client_id: "thing-1",
    timestamp: "2026-09-14 16:56:31.972123",
    timezone: "America/Los_Angeles",
    macros: [{ id: "mac1", name: "Phi2", filename: "phi2.js" }],
    questions_data: { plot: "A1" },
    annotations: [],
    user_id: ADA,
    latitude: 52.1,
    data: '{"a":1}',
    processed_timestamp: "2026-09-14 17:06:42.965",
    _commit_version: 1,
    _commit_timestamp: "2026-09-14 17:07:00",
  },
  {
    experiment_id: EXPERIMENT,
    id: 2,
    device_id: "d2",
    client_id: "PST-client",
    timestamp: "2026-09-13 01:00:00",
    timezone: "PST",
    macros: [],
    questions_data: { plot: "B2" },
    annotations: [],
    user_id: BEN,
    latitude: 3,
    processed_timestamp: "2026-09-13 01:10:00",
    _commit_version: 1,
    _commit_timestamp: "2026-09-13 01:11:00",
  },
  {
    experiment_id: "other",
    id: 3,
    timestamp: "2026-09-13 01:00:00",
    questions_data: {},
    annotations: [],
    _commit_version: 1,
    _commit_timestamp: "2026-09-13 01:11:00",
  },
];

const MACRO_RESULTS = [
  {
    experiment_id: EXPERIMENT,
    id: 11,
    raw_id: 1,
    timestamp: "2026-09-14 16:56:31.972123",
    user_id: ADA,
    client_id: "thing-1",
    macro_id: "mac1",
    macro_output: {
      PAR: 1,
      order: ["red", "blue"],
      nested: { x: 1.5, y: "s" },
      user_id: "a field, not the column",
      "Plot no.": "P1",
    },
    macro_output_text:
      '{"PAR":1,"Plot no.":"P1","nested":{"x":1.5,"y":"s"},"order":["red","blue"],"user_id":"a field, not the column"}',
    questions_data: { plot: "A1" },
    annotations: [],
    _commit_version: 1,
    _commit_timestamp: "2026-09-14 17:07:00",
  },
  {
    experiment_id: EXPERIMENT,
    id: 12,
    raw_id: 2,
    timestamp: "2026-09-13 01:00:00",
    user_id: BEN,
    macro_id: "mac1",
    macro_output: { PAR: 0.0000001, order: [] },
    macro_output_text: '{"PAR":1.0E-7,"order":[]}',
    questions_data: {},
    annotations: [],
    _commit_version: 1,
    _commit_timestamp: "2026-09-13 01:11:00",
  },
  {
    experiment_id: EXPERIMENT,
    id: 13,
    raw_id: 1,
    timestamp: "2026-09-14 16:56:31.972123",
    macro_id: "mac2",
    macro_output: { _items: [{ k: 1 }, { k: 2.5, j: "x" }] },
    macro_output_text: '[{"k":1},{"j":"x","k":2.5}]',
    questions_data: {},
    annotations: [],
    _commit_version: 1,
    _commit_timestamp: "2026-09-14 17:07:00",
  },
];

const UPLOADS = [
  {
    experiment_id: EXPERIMENT,
    id: "9007199254740993",
    upload_table_id: "t1",
    upload_table_name: "first name",
    created_by: ADA,
    uploaded_at: "2026-09-01 10:00:00",
    uploaded_data: { "Plot no.": 7, h: 0.1 },
    uploaded_data_text: '{"Plot no.":7,"h":0.1}',
    _commit_version: 1,
    _commit_timestamp: "2026-09-01 10:00:01",
  },
  {
    experiment_id: EXPERIMENT,
    id: 5,
    upload_table_id: "t1",
    upload_table_name: "renamed",
    created_by: ADA,
    uploaded_at: "2026-09-02 10:00:00",
    uploaded_data: { "Plot no.": 8, h: 1000 },
    uploaded_data_text: '{"Plot no.":8,"h":1000}',
    _commit_version: 1,
    _commit_timestamp: "2026-09-02 10:00:01",
  },
];

// Two feed batches of mac1, which the listing merges into one schema.
const PAYLOAD_SCHEMAS = [
  ["static", "raw_data", "questions_data", "OBJECT<plot: STRING>"],
  [
    "macro",
    "mac1",
    "macro_output",
    "OBJECT<PAR: BIGINT, `Plot no.`: STRING, nested: OBJECT<x: DOUBLE, y: STRING>, order: ARRAY<STRING>, user_id: STRING>",
  ],
  ["macro", "mac1", "macro_output", "OBJECT<PAR: DOUBLE, order: ARRAY<VOID>>"],
  ["macro", "mac1", "questions_data", "OBJECT<plot: STRING>"],
  ["macro", "mac2", "macro_output", "ARRAY<OBJECT<j: STRING, k: DOUBLE>>"],
  ["upload", "t1", "uploaded_data", "OBJECT<`Plot no.`: BIGINT, h: DOUBLE>"],
].map(([table_type, identifier, payload, schema]) => ({
  experiment_id: EXPERIMENT,
  table_type,
  identifier,
  payload,
  schema,
  _commit_version: 1,
}));

describe("ServingStoreAdapter against a store", () => {
  let admin: ClickHouseClient;
  let client: ServingStoreClientService;
  let adapter: ServingStoreAdapter;

  beforeAll(async () => {
    admin = testStoreAdmin({ json_type_escape_dots_in_keys: 1 });
    await emptyStore(admin);
    await admin.insert({ table: "measurements", values: MEASUREMENTS, format: "JSONEachRow" });
    await admin.insert({ table: "macro_results", values: MACRO_RESULTS, format: "JSONEachRow" });
    await admin.insert({ table: "uploads", values: UPLOADS, format: "JSONEachRow" });
    await admin.insert({
      table: "payload_schemas",
      values: PAYLOAD_SCHEMAS,
      format: "JSONEachRow",
    });

    const config = new ConfigService({
      servingStore: { url: STORE_URL, username: READER_USER, password: READER_PASSWORD },
    });
    client = new ServingStoreClientService(new ServingStoreConfigService(config));
    adapter = new ServingStoreAdapter(client);
  });

  afterAll(async () => {
    await client.onModuleDestroy();
    await emptyStore(admin);
    await admin.close();
  });

  async function rowsOf(params: Parameters<ServingStoreAdapter["buildExperimentQuery"]>[0]) {
    const query = adapter.buildExperimentQuery(params);
    assertSuccess(query);
    const data = await adapter.executeQuery(query.value);
    assertSuccess(data);
    return data.value;
  }

  it.each(["measurements", "macro_results", "uploads"])(
    "refuses a user's read of the %s table that names no experiment",
    async (table) => {
      const reader = createClient({
        url: STORE_URL,
        username: READER_USER,
        password: READER_PASSWORD,
        database: "store",
      });

      const refusal = await reader.query({ query: `SELECT count() FROM ${table}` }).then(
        () => undefined,
        (error: unknown) => error,
      );
      await reader.close();

      expect(refusal).toMatchObject({ type: "UNKNOWN_SETTING" });
    },
  );

  it("answers a failed read without its statement or the values in it", async () => {
    const result = await client.query(
      "SELECT missing_column FROM numbers(1) WHERE 'a-value-in-the-read' != ''",
    );

    assertFailure(result);
    expect(result.error.code).toBe("SERVING_STORE_QUERY_FAILED");
    expect(result.error.message).not.toContain("a-value-in-the-read");
    expect(result.error.message).not.toContain("missing_column");
  });

  it("lists the experiment's tables with their counts, newest rows and merged schemas", async () => {
    const result = await adapter.getExperimentTableMetadata(EXPERIMENT);
    assertSuccess(result);

    const tables = new Map(result.value.map((table) => [table.identifier, table]));
    expect([...tables.keys()].sort()).toEqual(["mac1", "mac2", "raw_data", "t1"]);

    const macro = tables.get("mac1");
    const macroSchema = VariantSchema.merge([PAYLOAD_SCHEMAS[1].schema, PAYLOAD_SCHEMAS[2].schema]);
    expect(macro).toMatchObject({ tableType: "macro", rowCount: 2, macroSchema });
    expect(macro?.macroSchema).toContain("PAR: DOUBLE");
    const fingerprint = `${macroSchema ?? ""}|OBJECT<plot: STRING>|||${MACRO_COLUMNS}`;
    expect(macro?.schemaRevision).toBe(createHash("md5").update(fingerprint).digest("hex"));

    expect(tables.get("raw_data")).toMatchObject({
      tableType: "static",
      rowCount: 2,
      latestRowAt: "2026-09-14T17:06:42.965Z",
      questionsSchema: "OBJECT<plot: STRING>",
    });
    expect(tables.get("t1")).toMatchObject({
      tableType: "upload",
      displayName: "renamed",
      rowCount: 2,
      latestRowAt: "2026-09-02T10:00:00.000Z",
    });
  });

  it("reads one table's newest row time as the listing reads it, and none for a table without rows", async () => {
    const listing = await adapter.getExperimentTableMetadata(EXPERIMENT);
    assertSuccess(listing);

    const reads = await Promise.all(
      listing.value.map(({ tableType, identifier }) =>
        adapter.getExperimentTableLatestRowAt(EXPERIMENT, tableType, identifier),
      ),
    );
    const missing = await adapter.getExperimentTableLatestRowAt(EXPERIMENT, "macro", "no-macro");

    const times = reads.map((read) => {
      assertSuccess(read);
      return read.value;
    });
    expect(listing.value).toHaveLength(4);
    expect(times).toEqual(listing.value.map(({ latestRowAt }) => latestRowAt));
    assertSuccess(missing);
    expect(missing.value).toBeNull();
  });

  it("answers the change mark inside a deadline as it does without one", async () => {
    const deadline = new AbortController();
    const since = "2020-01-01 00:00:00.000000";

    const [bound, unbound] = await Promise.all([
      adapter.readUntil(deadline.signal, () => adapter.getExperimentChangeMark(EXPERIMENT, since)),
      adapter.getExperimentChangeMark(EXPERIMENT, since),
    ]);

    assertSuccess(bound);
    assertSuccess(unbound);
    expect(bound.value.revision).toBe(unbound.value.revision);
  });

  it("moves a table's content revision for a row replaced in place, though its count, newest row and schema hold", async () => {
    const experiment = "content-revision";
    const upload = { ...UPLOADS[1], experiment_id: experiment };
    await admin.insert({ table: "uploads", values: [upload], format: "JSONEachRow" });
    const before = await adapter.getExperimentTableMetadata(experiment);
    const edited = {
      ...upload,
      uploaded_data: { "Plot no.": 8, h: 999 },
      uploaded_data_text: '{"Plot no.":8,"h":999}',
      _commit_version: 2,
    };
    await admin.insert({ table: "uploads", values: [edited], format: "JSONEachRow" });
    const after = await adapter.getExperimentTableMetadata(experiment);
    await admin.command({ query: `DELETE FROM uploads WHERE experiment_id = '${experiment}'` });

    assertSuccess(before);
    assertSuccess(after);
    const held = before.value.at(0);
    const replaced = after.value.at(0);
    expect(replaced).toMatchObject({
      rowCount: 1,
      latestRowAt: held?.latestRowAt,
      schemaRevision: held?.schemaRevision,
    });
    expect(held?.contentRevision).toEqual(expect.any(String));
    expect(replaced?.contentRevision).not.toBe(held?.contentRevision);
  });

  it("moves a table's content revision for a winning replacement stamped before the row it replaces", async () => {
    // A large insert stamped first can become visible after a small one stamped later.
    const experiment = "content-revision-order";
    const upload = {
      ...UPLOADS[1],
      experiment_id: experiment,
      uploaded_data: { "Plot no.": 1, h: 20 },
      uploaded_data_text: '{"Plot no.":1,"h":20}',
      arrived_at: "2026-11-25 10:00:01.000000",
    };
    await admin.insert({ table: "uploads", values: [upload], format: "JSONEachRow" });
    const before = await adapter.getExperimentTableMetadata(experiment);
    const replacement = {
      ...upload,
      uploaded_data: { "Plot no.": 2, h: 20 },
      uploaded_data_text: '{"Plot no.":2,"h":20}',
      _commit_version: 2,
      arrived_at: "2026-11-25 10:00:00.000000",
    };
    await admin.insert({ table: "uploads", values: [replacement], format: "JSONEachRow" });
    const after = await adapter.getExperimentTableMetadata(experiment);
    await admin.command({ query: `DELETE FROM uploads WHERE experiment_id = '${experiment}'` });

    assertSuccess(before);
    assertSuccess(after);
    const held = before.value.at(0);
    const replaced = after.value.at(0);
    expect(replaced).toMatchObject({
      rowCount: 1,
      displayName: held?.displayName,
      latestRowAt: held?.latestRowAt,
      schemaRevision: held?.schemaRevision,
    });
    expect(replaced?.contentRevision).not.toBe(held?.contentRevision);
  });

  describe("an experiment's change mark", () => {
    // Silver's commit time, which a reload writes as a row's insert time, so its rows land older.
    const COMMITTED_AT = "2026-09-14 17:07:00";
    // Its own month, so a merge forced here folds no other test's rows.
    const MARKED_AT = "2025-01-15 12:00:00";

    function rowOf(experiment: string, row: Record<string, unknown>) {
      return {
        ...MEASUREMENTS[0],
        experiment_id: experiment,
        timestamp: MARKED_AT,
        inserted_at: COMMITTED_AT,
        ...row,
      };
    }

    async function insert(experiment: string, rows: Record<string, unknown>[]) {
      await admin.insert({
        table: "measurements",
        values: rows.map((row) => rowOf(experiment, row)),
        format: "JSONEachRow",
      });
    }

    /** The rows the store read for the latest mark of the experiment, as its query log has it. */
    async function rowsLastMarkRead(experiment: string) {
      await admin.command({ query: "SYSTEM FLUSH LOGS" });
      const logged = await admin.query({
        query: `SELECT read_rows FROM system.query_log WHERE type = 'QueryFinish' AND user = {user:String} AND query LIKE {experiment:String} ORDER BY event_time_microseconds DESC LIMIT 1`,
        query_params: { user: READER_USER, experiment: `%'${experiment}'%` },
        format: "JSONEachRow",
      });
      const [{ read_rows: readRows }] = z
        .array(z.object({ read_rows: z.coerce.number() }))
        .parse(await logged.json());
      return readRows;
    }

    async function markOf(experiment: string, since: string | null) {
      const mark = await adapter.getExperimentChangeMark(experiment, since);
      assertSuccess(mark);
      return mark.value;
    }

    it("holds still while nothing arrives, counting from where it began", async () => {
      await insert("e-mark-quiet", [{ id: 1 }]);
      const first = await markOf("e-mark-quiet", null);

      expect(await markOf("e-mark-quiet", first.since)).toMatchObject({
        since: first.since,
        revision: first.revision,
      });
    });

    it("moves its next start up the store's clock, reading no rows that arrived before it", async () => {
      const experiment = "e-mark-cutoff";
      // Stamped long before the next start, as migration 0012 stamps every row already held.
      const anHourAgo = new Date(Date.now() - 60 * 60_000)
        .toISOString()
        .replace("T", " ")
        .replace("Z", "");
      await insert(
        experiment,
        Array.from({ length: 20_000 }, (_, id) => ({ id, arrived_at: anHourAgo })),
      );

      const wide = await markOf(experiment, "2020-01-01 00:00:00.000000");
      const narrow = await markOf(experiment, wide.next.since);

      expect(wide.next.since > wide.since).toBe(true);
      expect(wide.revision).not.toBe(wide.next.revision);
      expect(narrow).toMatchObject({ since: wide.next.since, revision: wide.next.revision });
      expect(await rowsLastMarkRead(experiment)).toBeLessThan(20_000);
    });

    it("counts from a start it gives in UTC, whatever the session's time zone", async () => {
      const experiment = "e-mark-zone";
      const zoned = new ServingStoreClientService(
        new ServingStoreConfigService(
          new ConfigService({
            servingStore: { url: STORE_URL, username: READER_USER, password: READER_PASSWORD },
          }),
        ),
      );
      vi.spyOn(client, "stream").mockImplementation((sql, settings, take) =>
        zoned.stream(sql, { ...settings, session_timezone: "Europe/Amsterdam" }, take),
      );
      const before = await markOf(experiment, null);

      await insert(experiment, [{ id: 1 }]);
      const after = await markOf(experiment, before.since);
      await zoned.onModuleDestroy();

      expect(after.revision).not.toBe(before.revision);
    });

    it("counts both of its starts in one read of the rows", async () => {
      const experiment = "e-mark-one-pass";
      await insert(
        experiment,
        Array.from({ length: 20_000 }, (_, id) => ({ id })),
      );

      const mark = await markOf(experiment, "2020-01-01 00:00:00.000000");

      expect(mark.revision.startsWith("20000:")).toBe(true);
      expect(mark.next.revision.startsWith("20000:")).toBe(true);
      expect(await rowsLastMarkRead(experiment)).toBeLessThan(2 * 20_000);
    });

    it("moves for a row that arrives with an older insert time than the rows held, as a reload sends", async () => {
      await insert("e-mark-late", [{ id: 1, inserted_at: "2026-11-24 10:00:00" }]);
      const before = await markOf("e-mark-late", null);

      await insert("e-mark-late", [{ id: 2, inserted_at: COMMITTED_AT }]);
      const after = await markOf("e-mark-late", before.since);

      expect(after.since).toBe(before.since);
      expect(after.revision).not.toBe(before.revision);
    });

    it("moves for a distinct row that arrives with the insert time the newest row has", async () => {
      await insert("e-mark-tied", [{ id: 1 }]);
      const before = await markOf("e-mark-tied", null);

      await insert("e-mark-tied", [{ id: 2 }]);

      expect((await markOf("e-mark-tied", before.since)).revision).not.toBe(before.revision);
    });

    it("moves for a winning replacement with the same insert time, after a merge folded it in", async () => {
      await insert("e-mark-replaced", [{ id: 1, _commit_version: 1 }]);
      const before = await markOf("e-mark-replaced", null);

      await insert("e-mark-replaced", [{ id: 1, _commit_version: 2, data: '{"a":2}' }]);
      await admin.command({ query: "OPTIMIZE TABLE measurements PARTITION 202501 FINAL" });

      expect((await markOf("e-mark-replaced", before.since)).revision).not.toBe(before.revision);
    });

    it("moves when only the experiment's payload schemas do", async () => {
      await insert("e-mark-schema", [{ id: 1 }]);
      const before = await markOf("e-mark-schema", null);

      await admin.insert({
        table: "payload_schemas",
        values: [{ ...PAYLOAD_SCHEMAS[0], experiment_id: "e-mark-schema" }],
        format: "JSONEachRow",
      });

      expect((await markOf("e-mark-schema", before.since)).revision).not.toBe(before.revision);
    });
  });

  describe("an experiment's activity", () => {
    const experiment = "e-activity";
    // The store's time as it read, which orders two counts as text.
    const STORE_MICROSECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

    /** A capture taken `hoursAgo`, as the feed writes it. */
    function capture(id: number, hoursAgo: number, userId: string | null, clientId: string | null) {
      return {
        ...MEASUREMENTS[0],
        experiment_id: experiment,
        id,
        device_id: `d${id}`,
        user_id: userId,
        client_id: clientId,
        timestamp: storeTime(new Date(Date.now() - hoursAgo * HOUR)),
      };
    }

    it("counts each capture once by its UTC date, and the last month's contributors and devices", async () => {
      const sentTwice = capture(1, 2, "u1", "c1");
      const counted = [
        sentTwice,
        capture(2, 72, "u2", "c2"),
        // In the window before, so on its day but not among the last month's people.
        capture(3, 40 * 24, "u3", "c3"),
        // Published by a logger, which names nobody.
        capture(7, 5, null, null),
        // Blank ids, which the hourly figures drop, name nobody either.
        capture(8, 6, " ", ""),
      ];
      const leftOut = [
        // A clock ahead of the store's, which the hourly views leave out too.
        capture(4, -2, "u4", "c4"),
        // Before the window before.
        capture(5, 70 * 24, "u5", "c5"),
        { ...capture(6, 2, "u6", "c6"), experiment_id: "e-activity-other" },
      ];
      await admin.insert({
        table: "measurements",
        values: [...counted, ...leftOut],
        format: "JSONEachRow",
      });
      // A separate insert puts the copy in its own part, so the read itself has to merge it.
      await admin.insert({ table: "measurements", values: [sentTwice], format: "JSONEachRow" });

      const result = await adapter.getExperimentActivity(experiment, 60);

      const days = new Map<string, number>();
      for (const { timestamp } of counted) {
        const date = timestamp.slice(0, 10);
        days.set(date, (days.get(date) ?? 0) + 1);
      }
      const expected = [...days]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, measurements]) => ({ date, experimentId: experiment, measurements }));
      assertSuccess(result);
      const { readAt, ...figures } = result.value;
      expect(figures).toEqual({ daily: expected, contributors: 2, devices: 2 });
      expect(readAt).toMatch(STORE_MICROSECONDS);
    });

    it("names nobody by an id that JavaScript's trim() empties, as the hourly figures drop it, and somebody by any other", async () => {
      const blank = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter(
        (char) => char.trim() === "",
      );
      // A C1 control and two format characters, which trim() keeps.
      const named = ["\u0085", "\u180E", "\u200B"];
      await admin.insert({
        table: "measurements",
        values: [...blank, ...named].map((id, index) => ({
          ...capture(100 + index, 1, id, `${id}${id}`),
          experiment_id: "e-activity-blank",
        })),
        format: "JSONEachRow",
      });

      const result = await adapter.getExperimentActivity("e-activity-blank", 60);

      assertSuccess(result);
      expect(blank).toHaveLength(25);
      expect(result.value).toMatchObject({ contributors: named.length, devices: named.length });
    });

    it("reads an experiment without rows as no days and nobody", async () => {
      const result = await adapter.getExperimentActivity("e-activity-quiet", 60);

      assertSuccess(result);
      const { readAt, ...figures } = result.value;
      expect(figures).toEqual({ daily: [], contributors: 0, devices: 0 });
      expect(readAt).toMatch(STORE_MICROSECONDS);
    });
  });

  it("reads a page in the warehouse's columns and cell text", async () => {
    const data = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: EXPERIMENT,
      variants: [
        { columnName: "questions_data", schema: "OBJECT<plot: STRING>", suffix: "answer" },
      ],
      exceptColumns: ["experiment_id", "custom_metadata"],
      ordering: { column: "timestamp", direction: "DESC" },
      limit: 5,
    });

    const names = data.columns.map(({ name }) => name);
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

    const first = Object.fromEntries(names.map((name, index) => [name, data.rows[0][index]]));
    expect(first).toMatchObject({
      id: "1",
      timestamp: "2026-09-14T16:56:31.972Z",
      date: "2026-09-14",
      macros: '[{"id":"mac1","name":"Phi2","filename":"phi2.js"}]',
      contributor: ADA,
      device: '["thing-1","thing-1 (d1)"]',
      latitude: "52.1",
      data: '{"a":1}',
      measurement_time_local: "2026-09-14 09:56:31",
      local_time: "09:56",
      annotations: "[]",
      plot: "A1",
    });

    const second = Object.fromEntries(names.map((name, index) => [name, data.rows[1][index]]));
    // A zone Spark accepts and the store does not know reads as no local time, not a failed read.
    expect(second).toMatchObject({ latitude: "3.0", measurement_time_local: null });
  });

  it("returns a sorted page's own rows, each in its newest copy", async () => {
    const row = {
      experiment_id: "e2",
      device_id: "d1",
      _commit_version: 1,
      _commit_timestamp: "2026-10-01 08:00:01",
    };
    const rows = [
      { ...row, id: 5, device_name: "oldest", timestamp: "2026-09-29 08:00:00" },
      { ...row, id: 6, device_name: "first", timestamp: "2026-09-30 08:00:00" },
      { ...row, id: 7, device_name: "newest", timestamp: "2026-10-01 08:00:00" },
    ];
    const copy = { ...rows[1], device_name: "second", _commit_version: 2 };
    // A separate insert puts the copy in its own part, so the read itself has to merge it.
    await admin.insert({ table: "measurements", values: rows, format: "JSONEachRow" });
    await admin.insert({ table: "measurements", values: [copy], format: "JSONEachRow" });

    const page = (offset: number) =>
      rowsOf({
        tableName: "raw_data",
        tableType: "static",
        experimentId: "e2",
        columns: ["id", "device_name"],
        ordering: { column: "timestamp", direction: "DESC" },
        limit: 1,
        offset,
      });

    expect((await page(0)).rows).toEqual([["7", "newest"]]);
    expect((await page(1)).rows).toEqual([["6", "second"]]);
    expect((await page(2)).rows).toEqual([["5", "oldest"]]);
  });

  it("returns a page sorted up its capture time from the table, each row in its newest copy as the view has it", async () => {
    const row = {
      experiment_id: "e-up",
      macro_id: "mac-up",
      macro_error: "first",
      questions_data: {},
      annotations: [],
      _commit_version: 1,
      _commit_timestamp: "2026-10-01 08:00:01",
    };
    const rows = [
      // Tied on time, with the key's raw_id against the id order, so storage order cannot pass.
      { ...row, id: 32, raw_id: 1, timestamp: "2026-09-30 08:00:00" },
      { ...row, id: 31, raw_id: 2, timestamp: "2026-09-30 08:00:00" },
      { ...row, id: 33, raw_id: 3, timestamp: "2026-09-29 08:00:00" },
      { ...row, id: 34, raw_id: 4, macro_id: "other", timestamp: "2026-09-28 08:00:00" },
    ];
    const copy = { ...rows[0], macro_error: "second", _commit_version: 2 };
    // A separate insert puts the copy in its own part, so the read itself has to merge it.
    await admin.insert({ table: "macro_results", values: rows, format: "JSONEachRow" });
    await admin.insert({ table: "macro_results", values: [copy], format: "JSONEachRow" });

    const read = (offset: number): StoreQueryParams => ({
      tableName: "mac-up",
      tableType: "macro",
      experimentId: "e-up",
      columns: ["id", "macro_error"],
      ordering: { column: "timestamp", direction: "ASC", rowId: "id" },
      limit: 1,
      offset,
    });
    const query = adapter.buildExperimentQuery(read(0));
    assertSuccess(query);
    const pages: unknown[][] = [];
    for (const offset of [0, 1, 2]) {
      pages.push(...(await rowsOf(read(offset))).rows);
    }
    const viewed = await client.query(
      "SELECT toString(id), macro_error FROM experiment_macro_results(experiment = 'e-up') WHERE ifNull(macro_id, '') = 'mac-up' ORDER BY timestamp, id",
    );
    assertSuccess(viewed);

    expect(query.value.sql).toContain("\nFROM macro_results FINAL\n");
    expect(query.value.experiment).toBe("e-up");
    expect(pages).toEqual([
      ["33", "first"],
      ["31", "first"],
      ["32", "second"],
    ]);
    expect(pages).toEqual(viewed.value.rows);
  });

  it("pages through rows that share a sort value, each on exactly one page", async () => {
    const row = {
      experiment_id: "e3",
      device_id: "d1",
      device_name: "Same name",
      _commit_version: 1,
      _commit_timestamp: "2026-10-01 08:00:01",
    };
    await admin.insert({
      table: "measurements",
      values: [
        { ...row, id: 21, timestamp: "2026-10-01 08:00:00" },
        { ...row, id: 22, timestamp: "2026-09-30 08:00:00" },
        { ...row, id: 23, timestamp: "2026-09-29 08:00:00" },
      ],
      format: "JSONEachRow",
    });

    const page = async (offset: number) =>
      (
        await rowsOf({
          tableName: "raw_data",
          tableType: "static",
          experimentId: "e3",
          columns: ["id"],
          ordering: { column: "device_name", direction: "ASC", rowId: "id" },
          limit: 1,
          offset,
        })
      ).rows;

    // Equal names fall back to the row id, as they do in the warehouse.
    expect([...(await page(0)), ...(await page(1)), ...(await page(2))]).toEqual([
      ["21"],
      ["22"],
      ["23"],
    ]);
  });

  it("flattens payload fields by type and keeps a field named like a column apart from it", async () => {
    const macroSchema = VariantSchema.merge([PAYLOAD_SCHEMAS[1].schema, PAYLOAD_SCHEMAS[2].schema]);
    const data = await rowsOf({
      tableName: "mac1",
      tableType: "macro",
      experimentId: EXPERIMENT,
      variants: [{ columnName: "macro_output", schema: macroSchema ?? "", suffix: "output" }],
      columns: ["id", "contributor", "PAR", "Plot no.", "nested", "order", "user_id"],
      ordering: { column: "PAR", direction: "ASC" },
    });

    expect(data.columns.map(({ type_text }) => type_text)).toEqual([
      "BIGINT",
      "STRUCT<id: STRING, name: STRING, avatar: STRING>",
      "DOUBLE",
      "STRING",
      "STRUCT<x: DOUBLE, y: STRING>",
      "ARRAY<STRING>",
      "STRING",
    ]);
    expect(data.rows).toEqual([
      ["12", BEN, "1.0E-7", null, null, "[]", null],
      ["11", ADA, "1.0", "P1", '{"x":"1.5","y":"s"}', '["red","blue"]', "a field, not the column"],
    ]);
  });

  it("preserves numeric and paired trace samples within a variant array in chart reads", async () => {
    const signals = [
      [1, "2"],
      [
        { t: 1700000000000, v: 4 },
        { t: 1700000000100, v: 6 },
      ],
      [true],
    ];
    await admin.insert({
      table: "uploads",
      values: signals.map((signal, index) => ({
        experiment_id: "mixed-trace",
        id: index + 1,
        upload_table_id: "traces",
        uploaded_at: "2026-09-01 10:00:00",
        uploaded_data: { signal },
        uploaded_data_text: JSON.stringify({ signal }),
        _commit_version: 1,
        _commit_timestamp: "2026-09-01 10:00:01",
      })),
      format: "JSONEachRow",
    });

    const data = await rowsOf({
      tableName: "traces",
      tableType: "upload",
      experimentId: "mixed-trace",
      variants: [
        { columnName: "uploaded_data", schema: "OBJECT<signal: ARRAY<VARIANT>>", suffix: "upload" },
      ],
      columns: ["signal"],
      ordering: { column: "id" },
      isChartRead: true,
    });

    expect(data.columns).toEqual([expect.objectContaining({ type_text: "ARRAY<VARIANT>" })]);
    expect(data.rows).toEqual([
      [JSON.stringify(["1", '"2"'])],
      [JSON.stringify(['{"t":1700000000000,"v":4}', '{"t":1700000000100,"v":6}'])],
      [JSON.stringify(["true"])],
    ]);
  });

  it("shows a macro's fields from its text as Spark wrote it, a null one apart from a missing one", async () => {
    // Each output as the feed sends it: the JSON column's value, which the store reprints and
    // drops null keys from, and Spark's text of gold's VARIANT. Then the cell the warehouse shows.
    const outputs: [Record<string, unknown>, string, string | null][] = [
      [{ "vH+": -0.00000289 }, '{"vH+":-2.89E-6}', "-2.89E-6"],
      [{ "vH+": 0.00000289 }, '{"vH+":0.00000289}', "0.00000289"],
      [{ "vH+": null }, '{"vH+":null}', "null"],
      [{}, "{}", null],
      [
        { "vH+": 1.2345678901234568e29 },
        '{"vH+":123456789012345678901234567890}',
        "123456789012345678901234567890",
      ],
      [{ "vH+": "NA" }, '{"vH+":"NA"}', '"NA"'],
    ];
    await admin.insert({
      table: "macro_results",
      values: outputs.map(([output, text], index) => ({
        experiment_id: "macro-numbers",
        id: 300 + index,
        raw_id: 300 + index,
        timestamp: "2026-09-13 01:00:00",
        macro_id: "mac3",
        macro_output: output,
        macro_output_text: text,
        questions_data: {},
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2026-09-13 01:11:00",
      })),
      format: "JSONEachRow",
    });

    const data = await rowsOf({
      tableName: "mac3",
      tableType: "macro",
      experimentId: "macro-numbers",
      variants: [
        { columnName: "macro_output", schema: "OBJECT<`vH+`: VARIANT>", suffix: "output" },
      ],
      columns: ["id", "vH+"],
      ordering: { column: "id" },
    });

    expect(data.rows.map(([, cell]) => cell)).toEqual(outputs.map(([, , cell]) => cell));
  });

  it("shows an upload's doubles as Spark wrote them, which a parquet upload writes in Java's form", async () => {
    await admin.insert({
      table: "uploads",
      values: [
        {
          experiment_id: "parquet",
          id: 1,
          upload_table_id: "t3",
          uploaded_at: "2026-09-01 10:00:00",
          uploaded_data: { ph: 0.00015, n: 12345678 },
          uploaded_data_text: '{"n":1.2345678E7,"ph":1.5E-4}',
          _commit_version: 1,
          _commit_timestamp: "2026-09-01 10:00:01",
        },
      ],
      format: "JSONEachRow",
    });

    const data = await rowsOf({
      tableName: "t3",
      tableType: "upload",
      experimentId: "parquet",
      variants: [
        {
          columnName: "uploaded_data",
          schema: "OBJECT<n: VARIANT, ph: VARIANT>",
          suffix: "upload",
        },
      ],
      columns: ["ph", "n"],
    });

    expect(data.rows).toEqual([["1.5E-4", "1.2345678E7"]]);
  });

  it("sorts and filters ids by a payload read whole as numbers", async () => {
    const values = [2, 3, 1.5, null];
    await admin.insert({
      table: "macro_results",
      values: values.map((value, index) => ({
        experiment_id: "whole",
        id: 40 + index,
        raw_id: 40 + index,
        timestamp: "2026-09-14 16:56:31.972123",
        macro_id: "mac3",
        macro_output: value === null ? null : { _value: value },
        macro_output_text: String(value),
        questions_data: {},
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2026-09-14 17:07:00",
      })),
      format: "JSONEachRow",
    });

    const query = {
      tableName: "mac3",
      tableType: "macro",
      experimentId: "whole",
      variants: [{ columnName: "macro_output", schema: "DOUBLE", suffix: "output" }],
      columns: ["id"],
      limit: 10,
    } satisfies Parameters<typeof rowsOf>[0];

    const sorted = await rowsOf({
      ...query,
      ordering: { column: "macro_output", direction: "ASC" },
    });
    expect(sorted.rows.filter(([id]) => id !== "43")).toEqual([["42"], ["40"], ["41"]]);

    const filtered = await rowsOf({
      ...query,
      ordering: { column: "id" },
      filters: [{ column: "macro_output", operator: "not_in", value: [2] }],
    });
    expect(filtered.rows).toEqual([["41"], ["42"], ["43"]]);
  });

  it.each([
    {
      tableType: "upload",
      columnName: "uploaded_data",
      suffix: "upload",
      table: "uploads",
      key: "upload_table_id",
    },
    {
      tableType: "macro",
      columnName: "macro_output",
      suffix: "output",
      table: "macro_results",
      key: "macro_id",
    },
  ] as const)(
    "excludes exact decimals from $tableType payloads in pages and charts",
    async ({ tableType, columnName, suffix, table, key }) => {
      const experimentId = `decimal-${tableType}`;
      const tableName = "dose-read";
      const payloads = [
        {
          json: { "dose.ml": 2.8, tiny: 1e-7, precise: 1 },
          text: '{"dose.ml":2.8,"tiny":1e-7,"precise":1}',
        },
        {
          json: { "dose.ml": 2.83, tiny: 2e-7, precise: 1 },
          text: '{"dose.ml":2.83,"tiny":2e-7,"precise":1.00000000000000000000000000000000001}',
        },
        { json: {}, text: "{}" },
        { json: { "dose.ml": 2.8, tiny: 1e-7, precise: 1 }, text: null },
      ];
      await admin.insert({
        table,
        values: payloads.map(({ json, text }, index) => ({
          experiment_id: experimentId,
          id: index + 1,
          [key]: tableName,
          ...(tableType === "upload"
            ? { uploaded_at: "2026-09-14 16:56:31" }
            : { raw_id: index + 1, timestamp: "2026-09-14 16:56:31" }),
          [columnName]: json,
          [`${columnName}_text`]: text,
          _commit_version: 1,
          _commit_timestamp: "2026-09-14 17:07:00",
        })),
        format: "JSONEachRow",
      });

      for (const isChartRead of [false, true]) {
        for (const [column, value] of [
          ["dose.ml", 2.8],
          ["tiny", "1e-7"],
          ["precise", 1],
        ] as const) {
          const { rows } = await rowsOf({
            experimentId,
            tableName,
            tableType,
            variants: [
              {
                columnName,
                schema:
                  "OBJECT<`dose.ml`: DECIMAL(3,2), tiny: DECIMAL(7,7), precise: DECIMAL(38,35)>",
                suffix,
              },
            ],
            columns: ["id"],
            filters: [{ column, operator: "not_in", value: [value] }],
            ordering: { column: "id" },
            isChartRead,
          });
          expect(rows).toEqual([["2"], ["3"]]);
        }
      }
    },
  );

  it.each([
    {
      type: "BOOLEAN",
      storeType: "Bool",
      rows: "(1, true), (2, false), (3, NULL)",
      tokens: [1],
      expected: [[2], [3]],
    },
    {
      type: "BOOLEAN",
      storeType: "Bool",
      rows: "(1, true), (2, false), (3, NULL)",
      tokens: [" FALSE ", "unknown"],
      expected: [[1], [3]],
    },
    {
      type: "DOUBLE",
      storeType: "Float64",
      rows: "(1, '0.0'), (2, '-0.0'), (3, '0.1'), (4, NULL)",
      tokens: [0],
      expected: [[3], [4]],
    },
    {
      type: "DOUBLE",
      storeType: "Float64",
      rows: "(1, '0.6923076923076923'), (2, '0.6923076923076924'), (3, NULL)",
      tokens: [0.6923076923076923],
      expected: [[2], [3]],
    },
    {
      type: "BIGINT",
      storeType: "Int64",
      rows: "(1, 9007199254740991), (2, 9007199254740992), (3, NULL)",
      tokens: [Number.MAX_SAFE_INTEGER, "9007199254740993"],
      expected: [[2], [3]],
    },
    {
      type: "DECIMAL(20,18)",
      storeType: "Decimal(20,18)",
      rows: "(1, '1'), (2, '1.0000000000000001'), (3, NULL)",
      tokens: ["1.0000000000000001"],
      expected: [[1], [2], [3]],
    },
    {
      type: "FLOAT",
      storeType: "Float32",
      rows: "(1, '0.0'), (2, '16777216'), (3, '0.1'), (4, NULL)",
      tokens: ["1e-50", 16777217, "0.1"],
      expected: [[1], [2], [4]],
    },
    {
      type: "DECIMAL(38,35)",
      storeType: "Decimal(38,35)",
      rows: "(1, '1'), (2, '1.00000000000000000000000000000000001'), (3, NULL)",
      tokens: [1],
      expected: [[2], [3]],
    },
  ])(
    "returns the expected rows for $type excluding $tokens",
    async ({ type, storeType, rows, tokens, expected }) => {
      const builder = new StoreQueryBuilder().read(
        { ...MEASUREMENTS_TABLE, columns: [{ name: "dose", type, expression: "dose" }] },
        EXPERIMENT,
      );
      const condition = buildFilterCondition(
        { column: "dose", operator: "not_in", value: tokens },
        builder,
      );
      const result = await client.query(
        `SELECT id FROM values('id Int32, dose Nullable(${storeType})', ${rows})
       WHERE ${condition} ORDER BY id`,
      );

      assertSuccess(result);
      expect(result.value.rows).toEqual(expected);
    },
  );

  it("excludes a scale-20 decimal while keeping its zero neighbour", async () => {
    const builder = new StoreQueryBuilder().read(
      {
        ...MEASUREMENTS_TABLE,
        columns: [{ name: "dose", type: "DECIMAL(24,20)", expression: "dose" }],
      },
      EXPERIMENT,
    );
    const condition = buildFilterCondition(
      { column: "dose", operator: "not_in", value: ["1e-20"] },
      builder,
    );
    const result = await client.query(
      `SELECT id FROM values('id Int32, dose Nullable(Decimal(24,20))',
        (1, '0'), (2, '0.00000000000000000001'), (3, NULL))
      WHERE ${condition} ORDER BY id`,
    );

    assertSuccess(result);
    expect(result.value.rows).toEqual([[1], [3]]);
  });

  it("reads a payload that is no object whole", async () => {
    const data = await rowsOf({
      tableName: "mac2",
      tableType: "macro",
      experimentId: EXPERIMENT,
      variants: [
        {
          columnName: "macro_output",
          schema: "ARRAY<OBJECT<j: STRING, k: DOUBLE>>",
          suffix: "output",
        },
      ],
      columns: ["macro_output"],
    });

    expect(data.rows).toEqual([['[{"j":null,"k":"1.0"},{"j":"x","k":"2.5"}]']]);
  });

  it("filters times given as ISO text, and text columns by numbers", async () => {
    const data = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: EXPERIMENT,
      columns: ["id"],
      filters: [
        { column: "timestamp", operator: "greater_than", value: "2026-09-14T00:00:00.000Z" },
        { column: "device_id", operator: "not_equals", value: 7 },
        { column: "contributor.id", operator: "in", value: [ADA, BEN] },
      ],
    });

    expect(data.rows).toEqual([["1"]]);
  });

  it("sorts by the ids a name sort orders, and by the pseudonym an anonymized experiment shows", async () => {
    const byName = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: EXPERIMENT,
      columns: ["id"],
      ordering: { column: "contributor.name", direction: "ASC", rowId: "id" },
      orderByIds: [[BEN], [ADA]],
    });
    expect(byName.rows).toEqual([["2"], ["1"]]);

    const byEqualNames = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: EXPERIMENT,
      columns: ["id"],
      ordering: { column: "contributor.name", direction: "ASC", rowId: "id" },
      orderByIds: [[BEN, ADA]],
    });
    expect(byEqualNames.rows).toEqual([["1"], ["2"]]);

    const pseudonym = (id: string) =>
      `Contributor-${createHash("sha256").update(`${EXPERIMENT}:${id}`).digest("hex").slice(0, 6).toUpperCase()}`;
    const expected = [ADA, BEN].sort((a, b) => (pseudonym(a) < pseudonym(b) ? -1 : 1));
    const byPseudonym = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: EXPERIMENT,
      columns: ["contributor"],
      ordering: {
        column: "contributor.id",
        direction: "ASC",
        mode: { kind: "pseudonym", salt: EXPERIMENT },
      },
    });
    expect(byPseudonym.rows).toEqual(expected.map((id) => [id]));
  });

  it("gives the anonymizer's pinned pair the pseudonym the anonymizer gives it", async () => {
    const builder = new StoreQueryBuilder();
    const pseudonym = builder.contributorPseudonym(
      builder.escapeValue(ADA),
      "5f3c1b9e-2a47-4d6b-9e1f-7a8c0d2b4e61",
    );

    const result = await client.query(`SELECT ${pseudonym}`);

    assertSuccess(result);
    expect(result.value.rows).toEqual([["Contributor-AC2F1B"]]);
  });

  it("only excludes matched built-in BIGINT values when other tokens cannot cast", async () => {
    const builder = new StoreQueryBuilder().read(MEASUREMENTS_TABLE, EXPERIMENT);
    async function readIds(operator: FilterCondition["operator"], value: FilterCondition["value"]) {
      const condition = buildFilterCondition({ column: "id", operator, value }, builder);
      const result = await client.query(
        `SELECT toString(id) FROM values('id Nullable(Int64)', 1, 2, 3, NULL) WHERE ${condition} ORDER BY id ASC NULLS LAST`,
      );
      assertSuccess(result);
      return result.value.rows;
    }

    for (const token of ["bad", "1d", "Infinity", "1e400"]) {
      expect(await readIds("not_in", [2, token])).toEqual([["1"], ["3"], [null]]);
    }
    expect(await readIds("not_in", ["bad"])).toEqual([["1"], ["2"], ["3"], [null]]);
    expect(await readIds("in", [2])).toEqual([["2"]]);
    expect(await readIds("not_equals", 2)).toEqual([["1"], ["3"]]);
  });

  it("sorts text answers by the number they hold, then text, then empty ones, as the warehouse does", async () => {
    const answers = ["10", "9", "abc", "", " 2.5 ", "+1"];
    await admin.insert({
      table: "measurements",
      values: answers.map((plot, index) => ({
        experiment_id: "numbers",
        id: 100 + index,
        timestamp: "2026-09-13 01:00:00",
        questions_data: { plot },
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2026-09-13 01:11:00",
      })),
      format: "JSONEachRow",
    });

    const data = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: "numbers",
      variants: [
        { columnName: "questions_data", schema: "OBJECT<plot: STRING>", suffix: "answer" },
      ],
      columns: ["plot"],
      ordering: {
        column: "plot",
        direction: "ASC",
        rowId: "id",
        mode: { kind: "numericString" },
      },
    });

    expect(data.rows).toEqual([["+1"], [" 2.5 "], ["9"], ["10"], ["abc"], [""]]);
  });

  describe("Number question answers", () => {
    // Each answer with the double Spark's cast reads it as on the warehouse.
    const answers: [string, string | null][] = [
      ["20", "20.0"],
      ["10", "10.0"],
      ["abc", null],
      ["", null],
      [" 10 ", "10.0"],
      ["10d", "10.0"],
      ["1e3", "1000.0"],
      ["51.986383", "51.986383"],
    ];
    const read = {
      tableName: "raw_data",
      tableType: "static",
      experimentId: "number-answers",
      variants: [
        {
          columnName: "questions_data",
          schema: "OBJECT<height: DOUBLE, plot: STRING>",
          suffix: "answer",
        },
      ],
    } satisfies Parameters<ServingStoreAdapter["buildExperimentQuery"]>[0];

    beforeAll(async () => {
      await admin.insert({
        table: "measurements",
        values: answers.map(([height], index) => ({
          experiment_id: "number-answers",
          id: 200 + index,
          timestamp: "2026-09-13 01:00:00",
          questions_data: { height, plot: "007" },
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: "2026-09-13 01:11:00",
        })),
        format: "JSONEachRow",
      });
    });

    it("reads each answer as Spark casts its text, and one that holds no number as null", async () => {
      const data = await rowsOf({ ...read, columns: ["id", "height"], ordering: { column: "id" } });

      expect(data.columns[1].type_text).toBe("DOUBLE");
      expect(data.rows.map(([, height]) => height)).toEqual(answers.map(([, cell]) => cell));
    });

    it("sorts answers by value, empty ones last both ways and the row id breaking ties", async () => {
      const sorted = async (direction: "ASC" | "DESC") =>
        (
          await rowsOf({
            ...read,
            columns: ["id"],
            ordering: { column: "height", direction, rowId: "id", mode: { kind: "number" } },
            limit: 8,
          })
        ).rows.map(([id]) => id);

      expect(await sorted("ASC")).toEqual(["201", "204", "205", "200", "207", "206", "202", "203"]);
      expect(await sorted("DESC")).toEqual([
        "206",
        "207",
        "200",
        "201",
        "204",
        "205",
        "202",
        "203",
      ]);
    });

    it("matches no row for text that holds no number, and compares text that does", async () => {
      const ids = async (filters: FilterCondition[]) =>
        (await rowsOf({ ...read, columns: ["id"], filters, ordering: { column: "id" } })).rows;

      expect(await ids([{ column: "height", operator: "equals", value: "n/a" }])).toEqual([]);
      expect(await ids([{ column: "height", operator: "in", value: ["10", ""] }])).toEqual([
        ["201"],
        ["204"],
        ["205"],
      ]);
      expect(await ids([{ column: "height", operator: "greater_than", value: 50 }])).toEqual([
        ["206"],
        ["207"],
      ]);
      expect(await ids([{ column: "plot", operator: "equals", value: "007" }])).toHaveLength(8);
    });

    it.each(["bad", "1d", "Infinity", "1e400"])(
      "keeps nulls and unlisted numbers when a not-in list contains %s",
      async (token) => {
        const { rows } = await rowsOf({
          ...read,
          columns: ["id", "height"],
          filters: [{ column: "height", operator: "not_in", value: [10, token] }],
          ordering: { column: "id" },
        });

        expect(rows).toEqual([
          ["200", "20.0"],
          ["202", null],
          ["203", null],
          ["206", "1000.0"],
          ["207", "51.986383"],
        ]);
      },
    );

    it("reads an answer of no finite number as Spark does, not as no value", async () => {
      const unbounded: [string, string][] = [
        ["NaN", "NaN"],
        ["Infinity", "Infinity"],
        ["-inf", "-Infinity"],
        ["1e400", "Infinity"],
      ];
      await admin.insert({
        table: "measurements",
        values: unbounded.map(([height], index) => ({
          experiment_id: "unbounded-answers",
          id: 220 + index,
          timestamp: "2026-09-13 01:00:00",
          questions_data: { height },
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: "2026-09-13 01:11:00",
        })),
        format: "JSONEachRow",
      });

      const data = await rowsOf({
        ...read,
        experimentId: "unbounded-answers",
        columns: ["height"],
        ordering: { column: "id" },
      });

      expect(data.rows).toEqual(unbounded.map(([, cell]) => [cell]));
    });

    it("sorts an answer of NaN above every number both ways, as Spark does", async () => {
      await admin.insert({
        table: "measurements",
        values: ["1", "NaN", "", "5"].map((height, index) => ({
          experiment_id: "nan-answers",
          id: 230 + index,
          timestamp: "2026-09-13 01:00:00",
          questions_data: { height },
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: "2026-09-13 01:11:00",
        })),
        format: "JSONEachRow",
      });
      const sorted = async (direction: "ASC" | "DESC") =>
        (
          await rowsOf({
            ...read,
            experimentId: "nan-answers",
            columns: ["id"],
            ordering: { column: "height", direction, rowId: "id", mode: { kind: "number" } },
          })
        ).rows.map(([id]) => id);

      expect(await sorted("ASC")).toEqual(["230", "233", "231", "232"]);
      expect(await sorted("DESC")).toEqual(["231", "233", "230", "232"]);
    });
  });

  it("filters and sorts devices by the serial numbers it is given", async () => {
    const data = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: EXPERIMENT,
      columns: ["id"],
      filters: [{ column: "device.serial_number", operator: "contains", value: "SN" }],
      ordering: { column: "device.serial_number", direction: "DESC" },
      deviceSerials: [
        ["thing-1", "SN-1"],
        ["PST-client", "SN-2"],
      ],
    });

    expect(data.rows).toEqual([["2"], ["1"]]);
  });

  describe("device labels", () => {
    // The rows the warehouse's device-label Spark test reads, with the same registry serials.
    const devices: [number, string | null, string | null, string | null][] = [
      [1, "c1", "d1", "MultispeQ"],
      [2, "c9", "d2", "Ambit"],
      [3, "c9", "d3", "Ambit"],
      [4, "phone-1", "d4", " "],
      [5, null, "imported-1", null],
      [6, "phone-1", null, "Probe"],
      [7, " ", " ", " "],
      [8, null, null, " Bench "],
      [9, "blank-phone", "blank", "Probe"],
      [10, "phone-only", null, null],
      [11, "c1", "other-sensor", "MultispeQ"],
    ];
    const serials: [string, string][] = [
      ["c1", " SN1 "],
      ["blank-phone", " "],
    ];
    const read: Pick<StoreQueryParams, "tableName" | "tableType" | "experimentId"> = {
      tableName: "raw_data",
      tableType: "static",
      experimentId: "devices",
    };

    beforeAll(async () => {
      await admin.insert({
        table: "measurements",
        values: devices.map(([id, client_id, device_id, device_name]) => ({
          experiment_id: "devices",
          id,
          client_id,
          device_id,
          device_name,
          timestamp: "2026-09-13 01:00:00",
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: "2026-09-13 01:11:00",
        })),
        format: "JSONEachRow",
      });
    });

    it("labels each device as the warehouse does", async () => {
      const data = await rowsOf({
        ...read,
        columns: ["id", "device.serial_number", "device"],
        deviceSerials: serials,
        ordering: { column: "id" },
      });

      expect(data.rows.map(([, label]) => label)).toEqual([
        " SN1 ",
        "Ambit (d2)",
        "Ambit (d3)",
        "phone-1 (d4)",
        "imported-1",
        "Probe (phone-1)",
        null,
        "Bench",
        "Probe (blank)",
        "phone-only",
        " SN1 ",
      ]);
      // The device itself comes back as its client id and its label, for the backend to finish.
      expect(data.rows[1][2]).toBe('["c9","Ambit (d2)"]');
      expect(data.rows[4][2]).toBe('[null,"imported-1"]');
    });

    it("filters and sorts by the label", async () => {
      const filtered = await rowsOf({
        ...read,
        columns: ["id"],
        filters: [{ column: "device.serial_number", operator: "equals", value: "Ambit (d2)" }],
        deviceSerials: serials,
      });
      expect(filtered.rows).toEqual([["2"]]);

      // A page, so the serials are read inside the statement that picks its keys too.
      const sorted = await rowsOf({
        ...read,
        columns: ["id"],
        ordering: { column: "device.serial_number" },
        deviceSerials: serials,
        limit: 3,
      });
      // No label sorts first, then the two rows of the registered device.
      expect(sorted.rows[0]).toEqual(["7"]);
      expect(sorted.rows.slice(1, 3).sort()).toEqual([["1"], ["11"]]);
    });

    // Rows 1 and 11 are one registered device, so either may come first.
    const wholeDeviceSorts: { direction: "ASC" | "DESC"; order: string[] }[] = [
      { direction: "ASC", order: ["7", "2", "3", "8", "6", "5", "4", "10", "1", "1", "9"] },
      { direction: "DESC", order: ["9", "1", "1", "10", "4", "5", "6", "8", "3", "2", "7"] },
    ];

    it.each(wholeDeviceSorts)(
      "sorts whole devices $direction by registry order, the unregistered by their labels",
      async ({ direction, order }) => {
        const sorted = await rowsOf({
          ...read,
          columns: ["id"],
          ordering: { column: "device", direction, rowId: "id" },
          orderByIds: [["c1"], ["blank-phone"]],
          deviceSerials: serials,
          limit: 11,
        });

        expect(sorted.rows.map(([id]) => (id === "11" ? "1" : id))).toEqual(order);
      },
    );

    // The devices Spark's MIN and MAX give the warehouse's SQL for the same rows, in
    // test_device_display_queries.py: c1's registry id sorts before blank-phone's.
    const deviceExtremes: { ids?: number[]; least: string | null; greatest: string | null }[] = [
      { least: "[null,null]", greatest: '["blank-phone","Probe (blank)"]' },
      { ids: [1, 9, 11], least: '["c1"," SN1 "]', greatest: '["blank-phone","Probe (blank)"]' },
      { ids: [2, 3, 5, 10], least: '[null,"Ambit (d2)"]', greatest: '[null,"phone-only"]' },
      { ids: [100], least: null, greatest: null },
    ];

    it.each(deviceExtremes)(
      "picks the least and greatest whole device of rows $ids as Spark does",
      async ({ ids, least, greatest }) => {
        const data = await rowsOf({
          ...read,
          isChartRead: true,
          filters: ids === undefined ? undefined : [{ column: "id", operator: "in", value: ids }],
          aggregation: {
            functions: [
              { column: "device", function: "min", alias: "least" },
              { column: "device", function: "max", alias: "greatest" },
            ],
          },
          orderByIds: [["c1"], ["blank-phone"]],
          deviceSerials: serials,
        });

        expect(data.rows).toEqual([[least, greatest]]);
      },
    );

    it("lists the labels as the device picker pages them", async () => {
      const labels = async (limit: number, offset: number) => {
        const projected = adapter.buildExperimentQuery({
          ...read,
          columns: ["device.serial_number"],
          deviceSerials: serials,
        });
        assertSuccess(projected);
        const data = await adapter.executeQuery(
          adapter.deviceLabelsQuery(projected.value, limit, offset),
        );
        assertSuccess(data);
        return data.value.rows.map(([label]) => label);
      };

      expect(await labels(1001, 0)).toEqual([
        " SN1 ",
        "Ambit (d2)",
        "Ambit (d3)",
        "Bench",
        "imported-1",
        "phone-1 (d4)",
        "phone-only",
        "Probe (blank)",
        "Probe (phone-1)",
      ]);
      expect(await labels(3, 3)).toEqual(["Bench", "imported-1", "phone-1 (d4)"]);
    });
  });

  it("keeps ids past 2^53 and names a table by its newest upload", async () => {
    const data = await rowsOf({
      tableName: "t1",
      tableType: "upload",
      experimentId: EXPERIMENT,
      variants: [
        {
          columnName: "uploaded_data",
          schema: "OBJECT<`Plot no.`: BIGINT, h: DOUBLE>",
          suffix: "upload",
        },
      ],
      columns: ["id", "Plot no.", "h"],
      ordering: { column: "uploaded_at" },
    });

    expect(data.rows).toEqual([
      ["9007199254740993", "7", "0.1"],
      ["5", "8", "1000.0"],
    ]);
  });

  it("compares a payload's integer past 2^53 with text as two doubles, as Spark does", async () => {
    // Raw text, since a JavaScript number cannot hold 2^53 + 1.
    const row = (id: number, plot: string) =>
      `{"experiment_id":"big-plots","id":${id},"upload_table_id":"t3","uploaded_at":"2026-09-03 10:00:00",` +
      `"uploaded_data":{"plot":${plot}},"uploaded_data_text":${JSON.stringify(`{"plot":${plot}}`)},` +
      `"_commit_version":1,"_commit_timestamp":"2026-09-03 10:00:01"}`;
    await admin.command({
      query: `INSERT INTO uploads FORMAT JSONEachRow ${row(1, "9007199254740992")} ${row(2, "9007199254740993")}`,
    });
    const ids = async (filters: FilterCondition[]) =>
      (
        await rowsOf({
          tableName: "t3",
          tableType: "upload",
          experimentId: "big-plots",
          variants: [
            { columnName: "uploaded_data", schema: "OBJECT<plot: BIGINT>", suffix: "upload" },
          ],
          columns: ["id"],
          filters,
          ordering: { column: "id" },
        })
      ).rows;

    const text = "9007199254740993";
    expect(await ids([{ column: "plot", operator: "equals", value: text }])).toEqual([
      ["1"],
      ["2"],
    ]);
    expect(await ids([{ column: "plot", operator: "in", value: [text] }])).toEqual([["1"], ["2"]]);
    expect(await ids([{ column: "plot", operator: "not_in", value: [text, "bad"] }])).toEqual([
      ["1"],
      ["2"],
    ]);
  });

  it("sorts a double field with NaN above every number, its distinct values too", async () => {
    const values: (number | string | undefined)[] = [1.5, "NaN", undefined, 3];
    await admin.insert({
      table: "uploads",
      values: values.map((h, index) => ({
        experiment_id: "nan-uploads",
        id: index + 1,
        upload_table_id: "t4",
        uploaded_at: "2026-09-04 10:00:00",
        uploaded_data: h === undefined ? {} : { h },
        uploaded_data_text: JSON.stringify(h === undefined ? {} : { h }),
        _commit_version: 1,
        _commit_timestamp: "2026-09-04 10:00:01",
      })),
      format: "JSONEachRow",
    });
    const read = {
      tableName: "t4",
      tableType: "upload",
      experimentId: "nan-uploads",
      variants: [{ columnName: "uploaded_data", schema: "OBJECT<h: DOUBLE>", suffix: "upload" }],
    } satisfies Parameters<ServingStoreAdapter["buildExperimentQuery"]>[0];
    const sorted = async (direction: "ASC" | "DESC") =>
      (await rowsOf({ ...read, columns: ["id"], ordering: { column: "h", direction } })).rows;

    expect(await sorted("ASC")).toEqual([["3"], ["1"], ["4"], ["2"]]);
    expect(await sorted("DESC")).toEqual([["2"], ["4"], ["1"], ["3"]]);
    const distinct = await rowsOf({
      ...read,
      columns: ["h"],
      distinct: true,
      ordering: { column: "h", direction: "DESC" },
    });
    expect(distinct.rows).toEqual([["NaN"], ["3.0"], ["1.5"], [null]]);
  });

  it("reads a key that ends in a backslash, and a missing array as null", async () => {
    await admin.insert({
      table: "uploads",
      values: [
        {
          experiment_id: "e2",
          id: 1,
          upload_table_id: "t2",
          uploaded_at: "2026-09-01 10:00:00",
          uploaded_data: { "Temp\\": 1, order: ["a"] },
          uploaded_data_text: JSON.stringify({ "Temp\\": 1, order: ["a"] }),
          _commit_version: 1,
          _commit_timestamp: "2026-09-01 10:00:01",
        },
        {
          experiment_id: "e2",
          id: 2,
          upload_table_id: "t2",
          uploaded_at: "2026-09-02 10:00:00",
          uploaded_data: { "Temp\\": 2 },
          uploaded_data_text: JSON.stringify({ "Temp\\": 2 }),
          _commit_version: 1,
          _commit_timestamp: "2026-09-02 10:00:01",
        },
      ],
      format: "JSONEachRow",
    });

    const data = await rowsOf({
      tableName: "t2",
      tableType: "upload",
      experimentId: "e2",
      variants: [
        {
          columnName: "uploaded_data",
          schema: "OBJECT<`Temp\\`: BIGINT, order: ARRAY<STRING>>",
          suffix: "upload",
        },
      ],
      columns: ["Temp\\", "order"],
      ordering: { column: "uploaded_at" },
    });

    expect(data.rows).toEqual([
      ["1", '["a"]'],
      ["2", null],
    ]);
  });

  it("serves a read the store holds in more than 25 MiB when its cells, as text, hold less", async () => {
    // Four null text cells take 36 bytes a row in the store's memory and 22 as JSON text.
    await admin.command({
      query: `INSERT INTO measurements (experiment_id, id, timestamp, questions_data, annotations, _commit_version, _commit_timestamp)
        SELECT 'big-page', number, toDateTime64('2026-09-13 01:00:00', 6, 'UTC'), map(), [], 1, toDateTime64('2026-09-13 01:11:00', 6, 'UTC')
        FROM numbers(800000)`,
    });

    const data = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: "big-page",
      columns: ["device_id", "device_name", "protocol_id", "workbook_run_id"],
    });

    expect(data.rows).toHaveLength(800_000);
    expect(data.truncated).toBe(false);
    expect(Buffer.byteLength(JSON.stringify(data.rows))).toBeLessThan(PAGE_BYTE_LIMIT);
  }, 30_000);

  it("stops reading a page before the row that takes its cells past the read limit", async () => {
    // Rows of a million bytes each, 40 MB in all and well under the store's own guard.
    await admin.command({
      query: `INSERT INTO measurements (experiment_id, id, timestamp, device_name, questions_data, annotations, _commit_version, _commit_timestamp)
        SELECT 'wide-page', number, toDateTime64('2026-09-13 01:00:00', 6, 'UTC'), repeat('x', 1000000), map(), [], 1, toDateTime64('2026-09-13 01:11:00', 6, 'UTC')
        FROM numbers(40)`,
    });

    const data = await rowsOf({
      tableName: "raw_data",
      tableType: "static",
      experimentId: "wide-page",
      columns: ["device_name"],
    });

    // 26 rows of 1,000,004 bytes and their separators fit 25 MiB; the 27th passes it.
    expect(data.truncated).toBe(true);
    expect(data.rows).toHaveLength(26);
  }, 30_000);

  it("counts a read and lists the experiment's ids", async () => {
    const query = adapter.buildExperimentQuery({
      tableName: "raw_data",
      tableType: "static",
      experimentId: EXPERIMENT,
    });
    assertSuccess(query);
    const count = await adapter.executeQuery(adapter.countQuery(query.value));
    assertSuccess(count);
    expect(count.value.rows).toEqual([["2"]]);

    const contributors = await adapter.getExperimentIds(EXPERIMENT, "contributor");
    const devices = await adapter.getExperimentIds(EXPERIMENT, "device");
    assertSuccess(contributors);
    assertSuccess(devices);
    expect(contributors.value.sort()).toEqual([ADA, BEN]);
    expect(devices.value.sort()).toEqual(["PST-client", "thing-1"]);
  });

  it("filters a page by its rows' flags, the phone's and those added afterwards alike", async () => {
    const experiment = "flagged-e";
    const reading = (id: number, annotations: unknown[]) => ({
      experiment_id: experiment,
      id,
      timestamp: `2026-09-14 10:00:0${id % 10}`,
      questions_data: {},
      annotations,
      _commit_version: 1,
      _commit_timestamp: "2026-09-14 10:01:00",
    });
    const phoneFlag = {
      id: "p1",
      rowId: "21",
      type: "flag",
      content: { text: null, flagType: "outlier" },
      createdBy: null,
      createdByName: null,
      createdAt: null,
      updatedAt: null,
    };
    await admin.insert({
      table: "measurements",
      values: [reading(21, [phoneFlag]), reading(22, []), reading(23, [])],
      format: "JSONEachRow",
    });
    // Row 23 carries a flag someone added afterwards, which Postgres holds.
    const params = (flagged: "only" | "exclude", added: string[]): StoreQueryParams => ({
      tableName: "raw_data",
      tableType: "static",
      experimentId: experiment,
      columns: ["id"],
      flagged: { kind: flagged, addedRowIds: added },
    });
    const sortedPage = async (flagged: "only" | "exclude", added: string[]) =>
      (await rowsOf({ ...params(flagged, added), ordering: { column: "id" } })).rows;
    const unsortedIds = async (flagged: "only" | "exclude", added: string[]) =>
      (await rowsOf(params(flagged, added))).rows.flat().sort();
    const count = async (flagged: "only" | "exclude", added: string[]) => {
      const query = adapter.buildExperimentQuery(params(flagged, added));
      assertSuccess(query);
      const counted = await adapter.executeQuery(adapter.countQuery(query.value));
      assertSuccess(counted);
      return counted.value.rows;
    };

    expect(await sortedPage("only", ["23"])).toEqual([["21"], ["23"]]);
    expect(await sortedPage("exclude", ["23"])).toEqual([["22"]]);
    expect(await unsortedIds("only", ["23"])).toEqual(["21", "23"]);
    expect(await count("only", ["23"])).toEqual([["2"]]);

    // Once the flag added afterwards is removed, only the phone's flag keeps its row.
    expect(await sortedPage("only", [])).toEqual([["21"]]);
    expect(await unsortedIds("only", [])).toEqual(["21"]);
    expect(await count("only", [])).toEqual([["1"]]);
    expect(await count("exclude", [])).toEqual([["2"]]);
  });

  it("runs the largest flagged read it takes, whose count fills the store's query size to the byte", async () => {
    const ids = Array.from(
      { length: 14_000 },
      (_, index) => `flagged-${String(index).padStart(56, "0")}`,
    );
    const read = (last: string) =>
      adapter.buildExperimentQuery({
        tableName: "raw_data",
        tableType: "static",
        experimentId: EXPERIMENT,
        columns: ["id"],
        ordering: { column: "id" },
        flagged: { kind: "only", addedRowIds: [...ids, last] },
      });
    let [fits, passes] = [0, 200_000];
    while (passes - fits > 1) {
      const middle = Math.floor((fits + passes) / 2);
      if (read("x".repeat(middle)).isSuccess()) {
        fits = middle;
      } else {
        passes = middle;
      }
    }

    const largest = read("x".repeat(fits));
    assertSuccess(largest);
    const countSql = adapter.countQuery(largest.value).sql;
    assertSuccess(await adapter.executeQuery(largest.value));
    assertSuccess(await adapter.executeQuery(adapter.countQuery(largest.value)));

    const refused = read("x".repeat(passes));
    assertFailure(refused);
    expect(refused.error.code).toBe("FLAGGED_READ_TOO_LARGE");
    // One byte more, sent anyway, is a statement the store refuses too.
    assertFailure(await client.query(countSql.replace("SELECT ", "SELECT  ")));
  }, 30_000);

  describe("custom metadata on a page", () => {
    const experiment = "metadata-e";
    // The three sheets' rows below together, as custom_metadata_schemas.json has gold type them.
    const schema =
      "OBJECT<`Plot no.`: BIGINT, area: DECIMAL(22,2), extra: STRING, note: STRING, soil: STRING>";

    // A sheet as the feed sends it, with the schema gold gives its rows alone.
    const sheet = (
      sheetId: string,
      createdAt: string,
      matchOn: string,
      sheetSchema: string,
      commit = 1,
    ) => ({
      experiment_id: experiment,
      sheet_id: sheetId,
      sheet_created_at: createdAt,
      match_on: matchOn,
      schema: sheetSchema,
      is_deleted: 0,
      _commit_version: commit,
    });

    // A sheet row as the feed sends it from the lakehouse's copy of the sheet.
    const sheetRow = (
      sheetId: string,
      createdAt: string,
      matchOn: string,
      identifier: string,
      fields: Record<string, unknown>,
    ) => ({
      experiment_id: experiment,
      sheet_id: sheetId,
      sheet_created_at: createdAt,
      match_on: matchOn,
      identifier,
      fields: JSON.stringify(fields),
      is_deleted: 0,
      _commit_version: 1,
      _commit_timestamp: "2026-09-14 10:01:00",
    });

    const reading = (id: number, plot: string | null, deviceId: string | null) => ({
      experiment_id: experiment,
      id,
      device_id: deviceId,
      timestamp: `2026-09-14 10:00:0${id % 10}`,
      questions_data: plot === null ? {} : { plot },
      annotations: [],
      _commit_version: 1,
      _commit_timestamp: "2026-09-14 10:01:00",
    });

    /** The experiment's sheets as the store lists them, and their schemas joined. */
    async function sheetsOf(experimentId: string) {
      const sheets = await adapter.getMetadataSheets(experimentId);
      assertSuccess(sheets);
      const joined = VariantSchema.mergeKeepingDecimals(
        sheets.value.flatMap((listed) => listed.schema ?? []),
      );
      return { sheets: sheets.value, schema: joined ?? "" };
    }

    async function page(
      params: Partial<Parameters<ServingStoreAdapter["buildExperimentQuery"]>[0]>,
      experimentId = experiment,
    ) {
      const { sheets, schema: joined } = await sheetsOf(experimentId);
      const data = await rowsOf({
        tableName: "raw_data",
        tableType: "static",
        experimentId,
        variants: [{ columnName: "custom_metadata", schema: joined, suffix: "metadata" }],
        metadataSheets: sheets,
        ...params,
      });
      return data.rows;
    }

    beforeAll(async () => {
      await admin.insert({
        table: "measurements",
        values: [
          reading(31, "A1", "d1"),
          reading(32, "B2", "d2"),
          reading(33, "Z9", "d9"),
          reading(34, null, null),
        ],
        format: "JSONEachRow",
      });
      // The first row of each identifier wins, as the feed matches them.
      await admin.insert({
        table: "metadata_rows",
        values: [
          sheetRow("s-old", "2026-09-01 08:00:00", "plot", "A1", {
            "Plot no.": 3,
            area: 1.15,
            note: "dry",
            soil: "clay",
          }),
          sheetRow("s-old", "2026-09-01 08:00:00", "plot", "B2", {
            area: 12.25,
            note: "wet",
            soil: "sand",
          }),
          sheetRow("s-new", "2026-09-02 08:00:00", "column:device_id", "d1", { soil: "loam" }),
          sheetRow("s-new", "2026-09-02 08:00:00", "column:device_id", "d2", {
            area: 5,
            note: null,
          }),
          sheetRow("s-other", "2026-09-03 08:00:00", "column:timezone", "UTC", {
            extra: "matches nothing",
          }),
        ],
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_sheets",
        values: [
          sheet(
            "s-old",
            "2026-09-01 08:00:00",
            "plot",
            "OBJECT<`Plot no.`: BIGINT, area: DECIMAL(4,2), note: STRING, soil: STRING>",
          ),
          sheet(
            "s-new",
            "2026-09-02 08:00:00",
            "column:device_id",
            "OBJECT<area: BIGINT, note: VOID, soil: STRING>",
          ),
          sheet("s-other", "2026-09-03 08:00:00", "column:timezone", "OBJECT<extra: STRING>"),
        ],
        format: "JSONEachRow",
      });
    });

    it("folds the sheets oldest first, writes decimals at their scale and leaves an unmatched row null", async () => {
      const rows = await page({
        columns: ["id", "soil", "area", "note", "Plot no.", "extra"],
        ordering: { column: "id", direction: "ASC" },
        limit: 10,
      });

      expect(rows).toEqual([
        ["31", "loam", "1.15", "dry", "3", null],
        ["32", "sand", "5.00", null, null, null],
        ["33", null, null, null, null, null],
        ["34", null, null, null, null, null],
      ]);
    });

    it("sorts and filters by a metadata field, reading the whole table's metadata for the page's keys", async () => {
      const byArea = await page({
        columns: ["id", "area"],
        ordering: { column: "area", direction: "DESC" },
        limit: 2,
      });
      const loam = await page({
        columns: ["id"],
        filters: [{ column: "soil", operator: "equals", value: "loam" }],
        ordering: { column: "id", direction: "ASC" },
        limit: 10,
      });

      expect(byArea).toEqual([
        ["32", "5.00"],
        ["31", "1.15"],
      ]);
      expect(loam).toEqual([["31"]]);
    });

    it("finds text in a decimal as its cell shows it, at its scale", async () => {
      const rows = await page({
        columns: ["id"],
        filters: [{ column: "area", operator: "contains", value: "5.00" }],
        limit: 10,
      });

      expect(rows).toEqual([["32"]]);
    });

    it("finds a decimal by its text in a list, as Spark compares the two as doubles", async () => {
      const rows = await page({
        columns: ["id"],
        filters: [{ column: "area", operator: "in", value: ["1.15", "5"] }],
        ordering: { column: "id", direction: "ASC" },
        limit: 10,
      });

      expect(rows).toEqual([["31"], ["32"]]);
    });

    it("finds a decimal by a number in a list that also holds text, as Spark compares them all as doubles", async () => {
      const rows = await page({
        columns: ["id"],
        filters: [{ column: "area", operator: "in", value: [1.15, "garbage"] }],
        limit: 10,
      });

      expect(rows).toEqual([["31"]]);
    });

    it("lists the sheets oldest first, and their schemas join as gold types their rows together", async () => {
      const { sheets, schema: joined } = await sheetsOf(experiment);

      expect(sheets.map(({ id, matchOn }) => [id, matchOn])).toEqual([
        ["s-old", "plot"],
        ["s-new", "column:device_id"],
        ["s-other", "column:timezone"],
      ]);
      expect(joined).toBe(schema);
    });

    it("lists a sheet at its newest commit, and no longer once it is deleted", async () => {
      const edited = "edited-e";
      await admin.insert({
        table: "metadata_sheets",
        values: [
          {
            ...sheet("s1", "2026-09-01 08:00:00", "plot", "OBJECT<soil: STRING>"),
            experiment_id: edited,
          },
          {
            ...sheet("s1", "2026-09-01 08:00:00", "plot", "OBJECT<area: BIGINT>", 2),
            experiment_id: edited,
          },
          {
            ...sheet("s2", "2026-09-02 08:00:00", "plot", "OBJECT<ph: BIGINT>"),
            experiment_id: edited,
          },
          {
            ...sheet("s2", "2026-09-02 08:00:00", "plot", "OBJECT<ph: BIGINT>", 3),
            experiment_id: edited,
            is_deleted: 1,
          },
        ],
        format: "JSONEachRow",
      });

      const sheets = await adapter.getMetadataSheets(edited);

      assertSuccess(sheets);
      expect(sheets.value).toEqual([
        { id: "s1", matchOn: "plot", schema: "OBJECT<area: BIGINT>", version: "2" },
      ]);
    });

    it("reads a sheet's numbers as written, past a double's digits, and finds a row by its exact value", async () => {
      const digits = "digits-e";
      const rows = [
        { plot: "D1", v: 9284706.999413481, "Plot no.": 1, note: null },
        { plot: "D2", v: 29667.680253587514, "Plot no.": 2, note: "dry" },
      ];
      await admin.insert({
        table: "measurements",
        values: rows.map(({ plot }, index) => ({
          ...reading(51 + index, plot, null),
          experiment_id: digits,
        })),
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_rows",
        values: rows.map(({ plot, ...fields }) => ({
          ...sheetRow("s-digits", "2026-09-01 08:00:00", "plot", plot, fields),
          experiment_id: digits,
        })),
        format: "JSONEachRow",
      });
      // As custom_metadata_schemas.json has gold type the two fractions, with the rest of the row.
      await admin.insert({
        table: "metadata_sheets",
        values: [
          {
            ...sheet(
              "s-digits",
              "2026-09-01 08:00:00",
              "plot",
              "OBJECT<`Plot no.`: BIGINT, note: STRING, v: DECIMAL(19,12)>",
            ),
            experiment_id: digits,
          },
        ],
        format: "JSONEachRow",
      });

      const shown = await page(
        {
          columns: ["id", "v", "Plot no.", "note"],
          ordering: { column: "id", direction: "ASC" },
          limit: 10,
        },
        digits,
      );
      const found = await page(
        {
          columns: ["id"],
          filters: [{ column: "v", operator: "equals", value: 29667.680253587514 }],
          limit: 10,
        },
        digits,
      );

      expect(shown).toEqual([
        ["51", "9284706.999413481000", "1", null],
        ["52", "29667.680253587514", "2", "dry"],
      ]);
      expect(found).toEqual([["52"]]);
    });

    it("compares the original decimal in a sheet with nested keys and honours null and missing fields", async () => {
      const experimentId = "nested-decimals";
      const field = "dose.2\\";
      const key = JSON.stringify(field);
      const older = "2026-09-01 08:00:00";
      const newer = "2026-09-02 08:00:00";

      await admin.insert({
        table: "measurements",
        values: [1, 2, 3, 4, 5].map((id) => ({
          ...reading(id, String(id), null),
          experiment_id: experimentId,
        })),
        format: "JSONEachRow",
      });
      const neighbour = "1.00000000000000000000000000000000001";
      const nested = `"sibling":{${key}:1},"note":${JSON.stringify(`Example "${field}": 1.2`)}`;
      const fields = [
        [1, `{${nested},${key}:1}`],
        [2, `{${nested}, ${key}: ${neighbour}}`],
        [3, `{${nested}}`],
        [4, `{${nested},${key}:null}`],
        [5, `{${nested}}`],
      ] as const;
      await admin.insert({
        table: "metadata_rows",
        values: [
          ...fields.map(([id, fields]) => ({
            ...sheetRow("s-new", newer, "plot", String(id), {}),
            fields,
            experiment_id: experimentId,
          })),
          ...[4, 5].map((id) => ({
            ...sheetRow("s-old", older, "plot", String(id), { [field]: 1 }),
            experiment_id: experimentId,
          })),
        ],
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_sheets",
        values: [
          sheet("s-old", older, "plot", `OBJECT<\`${field}\`: DECIMAL(38,35)>`),
          sheet(
            "s-new",
            newer,
            "plot",
            `OBJECT<\`${field}\`: DECIMAL(38,35), sibling: OBJECT<\`${field}\`: BIGINT>, note: STRING>`,
          ),
        ].map((value) => ({ ...value, experiment_id: experimentId })),
        format: "JSONEachRow",
      });

      const rows = (filter: FilterCondition) =>
        page({ columns: ["id"], ordering: { column: "id" }, filters: [filter] }, experimentId);
      expect(await rows({ column: field, operator: "not_in", value: [1] })).toEqual([
        ["2"],
        ["3"],
        ["4"],
      ]);
    });

    it("ignores an escaped sibling key when excluding a flat sheet decimal", async () => {
      const experimentId = "escaped-metadata-decimals";
      const sibling = 'A"dose';
      const created = "2026-09-01 08:00:00";
      const fields = [
        { [sibling]: 2.5, dose: 1.25 },
        { [sibling]: 1.25, dose: 2.5 },
        { [sibling]: 1.25 },
      ];
      await admin.insert({
        table: "measurements",
        values: fields.map((_, index) => ({
          ...reading(index + 1, String(index + 1), null),
          experiment_id: experimentId,
        })),
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_rows",
        values: fields.map((fields, index) => ({
          ...sheetRow("s-escaped", created, "plot", String(index + 1), fields),
          experiment_id: experimentId,
        })),
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_sheets",
        values: [
          {
            ...sheet(
              "s-escaped",
              created,
              "plot",
              'OBJECT<`A"dose`: DECIMAL(3,2), dose: DECIMAL(3,2)>',
            ),
            experiment_id: experimentId,
          },
        ],
        format: "JSONEachRow",
      });

      const rows = await page(
        {
          columns: ["id"],
          ordering: { column: "id" },
          filters: [{ column: "dose", operator: "not_in", value: [1.25] }],
        },
        experimentId,
      );
      expect(rows).toEqual([["2"], ["3"]]);
    });

    it("reads only a row's own keys, never a key nested in one of its values", async () => {
      const nested = "nested-e";
      await admin.insert({
        table: "measurements",
        values: [{ ...reading(61, "N1", null), experiment_id: nested }],
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_rows",
        values: [
          sheetRow("s-flat", "2026-09-01 08:00:00", "plot", "N1", { soil: "clay" }),
          sheetRow("s-nested", "2026-09-02 08:00:00", "plot", "N1", { extra: { soil: "sand" } }),
          sheetRow("s-nested", "2026-09-02 08:00:00", "plot", "N2", { soil: "silt" }),
        ].map((row) => ({ ...row, experiment_id: nested })),
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_sheets",
        values: [
          sheet("s-flat", "2026-09-01 08:00:00", "plot", "OBJECT<soil: STRING>"),
          sheet(
            "s-nested",
            "2026-09-02 08:00:00",
            "plot",
            "OBJECT<extra: OBJECT<soil: STRING>, soil: STRING>",
          ),
        ].map((row) => ({ ...row, experiment_id: nested })),
        format: "JSONEachRow",
      });

      const rows = await page({ columns: ["id", "soil"], limit: 10 }, nested);

      expect(rows).toEqual([["61", "clay"]]);
    });

    it("reads only a row's own keys where a field holds an object in one row and text in another", async () => {
      const mixed = "mixed-object-e";
      await admin.insert({
        table: "measurements",
        values: [{ ...reading(62, "V1", null), experiment_id: mixed }],
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_rows",
        values: [
          sheetRow("s-flat", "2026-09-01 08:00:00", "plot", "V1", { soil: "clay" }),
          sheetRow("s-mixed", "2026-09-02 08:00:00", "plot", "V1", { extra: { soil: "sand" } }),
          sheetRow("s-mixed", "2026-09-02 08:00:00", "plot", "V2", { extra: "none", soil: "silt" }),
        ].map((row) => ({ ...row, experiment_id: mixed })),
        format: "JSONEachRow",
      });
      // As custom_metadata_schemas.json has gold type an object and text under one field.
      await admin.insert({
        table: "metadata_sheets",
        values: [
          sheet("s-flat", "2026-09-01 08:00:00", "plot", "OBJECT<soil: STRING>"),
          sheet("s-mixed", "2026-09-02 08:00:00", "plot", "OBJECT<extra: VARIANT, soil: STRING>"),
        ].map((row) => ({ ...row, experiment_id: mixed })),
        format: "JSONEachRow",
      });

      const rows = await page({ columns: ["id", "soil"], limit: 10 }, mixed);

      expect(rows).toEqual([["62", "clay"]]);
    });

    it("shows an explicit null in a mix of kinds as null, as the warehouse does, and a missing key as none", async () => {
      const mixed = "mixed-e";
      const plots = ["M1", "M2", "M3", "M4"];
      await admin.insert({
        table: "measurements",
        values: plots.map((plot, index) => ({
          ...reading(71 + index, plot, null),
          experiment_id: mixed,
        })),
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_rows",
        values: [
          sheetRow("s-mix", "2026-09-01 08:00:00", "plot", "M1", { mix: 5 }),
          sheetRow("s-mix", "2026-09-01 08:00:00", "plot", "M2", { mix: "dry" }),
          sheetRow("s-mix", "2026-09-01 08:00:00", "plot", "M3", { mix: null }),
          sheetRow("s-mix", "2026-09-01 08:00:00", "plot", "M4", { soil: "clay" }),
        ].map((row) => ({ ...row, experiment_id: mixed })),
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_sheets",
        values: [
          {
            ...sheet("s-mix", "2026-09-01 08:00:00", "plot", "OBJECT<mix: VARIANT, soil: STRING>"),
            experiment_id: mixed,
          },
        ],
        format: "JSONEachRow",
      });

      const shown = await page(
        { columns: ["id", "mix"], ordering: { column: "id", direction: "ASC" }, limit: 10 },
        mixed,
      );
      const nulls = await page(
        {
          columns: ["id"],
          filters: [{ column: "mix", operator: "contains", value: "null" }],
          limit: 10,
        },
        mixed,
      );

      expect(shown).toEqual([
        ["71", "5"],
        ["72", '"dry"'],
        ["73", "null"],
        ["74", null],
      ]);
      expect(nulls).toEqual([["73"]]);
    });

    it("reads integers past the 64-bit ranges as the warehouse does, with the rest of their row", async () => {
      const codes = "codes-e";
      const rows = [
        { plot: "C1", soil: "clay", code: 2 ** 64 },
        { plot: "C2", soil: "sand", code: 1e20 },
        { plot: "C3", soil: "silt", code: -(2 ** 63) },
        {
          plot: "C4",
          soil: "loam",
          code: Number("-1234567890123456800"),
          small: Number("-1234567890123456800"),
        },
      ];
      // As custom_metadata_schemas.json has gold type these rows.
      const codesSchema = "OBJECT<code: DECIMAL(21,0), small: BIGINT, soil: STRING>";
      await admin.insert({
        table: "measurements",
        values: rows.map(({ plot }, index) => ({
          ...reading(41 + index, plot, null),
          experiment_id: codes,
        })),
        format: "JSONEachRow",
      });
      // Spark writes these integers as plain digits.
      await admin.insert({
        table: "metadata_rows",
        values: rows.map(({ plot, ...fields }) => ({
          ...sheetRow("s-codes", "2026-09-01 08:00:00", "plot", plot, fields),
          experiment_id: codes,
        })),
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "metadata_sheets",
        values: [
          {
            ...sheet("s-codes", "2026-09-01 08:00:00", "plot", codesSchema),
            experiment_id: codes,
          },
        ],
        format: "JSONEachRow",
      });

      const rowsRead = await page(
        {
          columns: ["id", "soil", "code", "small"],
          ordering: { column: "id", direction: "ASC" },
          limit: 10,
        },
        codes,
      );

      expect(rowsRead).toEqual([
        ["41", "clay", "18446744073709552000", null],
        ["42", "sand", "100000000000000000000", null],
        ["43", "silt", "-9223372036854776000", null],
        ["44", "loam", "-1234567890123456800", "-1234567890123456800"],
      ]);
    });

    describe("a wide sheet under the reader's limits", () => {
      const wide = "wide-e";
      const readings = 100_000;
      const plots = 5_000;
      const columns = Array.from({ length: 60 }, (_, n) => `c${String(n).padStart(2, "0")}`);
      const plotFields = Array.from({ length: plots }, (_, plot) => ({
        area: plot / 4,
        ...Object.fromEntries(columns.map((column) => [column, `v${plot % 50}-${column}`])),
      }));
      // Gold types a quarter's fractions and the whole plots together as DECIMAL(22,2).
      const wideSchema = `OBJECT<area: DECIMAL(22,2), ${columns.map((column) => `${column}: STRING`).join(", ")}>`;
      let capped: ServingStoreClientService;
      let cappedAdapter: ServingStoreAdapter;

      function wideQuery(
        params: Partial<Parameters<ServingStoreAdapter["buildExperimentQuery"]>[0]>,
      ) {
        const query = cappedAdapter.buildExperimentQuery({
          tableName: "raw_data",
          tableType: "static",
          experimentId: wide,
          variants: [{ columnName: "custom_metadata", schema: wideSchema, suffix: "metadata" }],
          metadataSheets: [{ id: "s-wide", matchOn: "plot", schema: wideSchema, version: "1" }],
          ...params,
        });
        assertSuccess(query);
        return query.value;
      }

      async function wideRows(
        params: Partial<Parameters<ServingStoreAdapter["buildExperimentQuery"]>[0]>,
      ) {
        const data = await cappedAdapter.executeQuery(wideQuery(params));
        assertSuccess(data);
        return data.value.rows;
      }

      beforeAll(async () => {
        // The reader on the dev store's two cores; the client adds a URL's settings to its own.
        const url = new URL(STORE_URL);
        url.searchParams.set("clickhouse_setting_max_threads", "2");
        const config = new ConfigService({
          servingStore: { url: url.href, username: READER_USER, password: READER_PASSWORD },
        });
        capped = new ServingStoreClientService(new ServingStoreConfigService(config));
        cappedAdapter = new ServingStoreAdapter(capped);

        const start = Date.UTC(2026, 8, 1);
        await admin.insert({
          table: "measurements",
          values: Array.from({ length: readings }, (_, id) => ({
            experiment_id: wide,
            id,
            device_id: "d1",
            timestamp: new Date(start + id * 1000).toISOString().replace("T", " ").slice(0, 19),
            questions_data: { plot: `P${id % plots}` },
            annotations: [],
            _commit_version: 1,
            _commit_timestamp: "2026-09-14 10:01:00",
          })),
          format: "JSONEachRow",
        });
        await admin.insert({
          table: "metadata_rows",
          values: plotFields.map((fields, plot) => ({
            ...sheetRow("s-wide", "2026-09-01 08:00:00", "plot", `P${plot}`, fields),
            experiment_id: wide,
          })),
          format: "JSONEachRow",
        });
      }, 120_000);

      afterAll(async () => {
        await capped.onModuleDestroy();
      });

      it("sorts and filters a page by a metadata field", async () => {
        const byArea = await wideRows({
          columns: ["id", "area"],
          ordering: { column: "area", direction: "DESC" },
          limit: 10,
        });
        const filtered = await wideRows({
          columns: ["id", "c07"],
          filters: [{ column: "c07", operator: "equals", value: "v3-c07" }],
          ordering: { column: "id", direction: "ASC" },
          limit: 3,
        });

        expect(byArea).toHaveLength(10);
        expect(new Set(byArea.map(([, area]) => area))).toEqual(new Set(["1249.75"]));
        expect(filtered).toEqual([
          ["3", "v3-c07"],
          ["53", "v3-c07"],
          ["103", "v3-c07"],
        ]);
      }, 60_000);

      it("lists a metadata field's distinct values and counts a filtered page", async () => {
        const values = await wideRows({ columns: ["c07"], distinct: true, limit: 100 });
        const count = await cappedAdapter.executeQuery(
          cappedAdapter.countQuery(
            wideQuery({ filters: [{ column: "c07", operator: "equals", value: "v3-c07" }] }),
          ),
        );

        expect(values).toHaveLength(50);
        assertSuccess(count);
        expect(count.value.rows).toEqual([[String(readings / 50)]]);
      }, 60_000);
    });
  });

  describe("a device's reads", () => {
    const from = "2026-10-19T00:00:00.000Z";
    const to = "2026-10-19T23:59:59.000Z";
    const first = "device-e1";
    const second = "device-e2";

    // dev-1 runs 2.2 for one row and rolls back, reports no battery at 12:10 and has a row after the
    // window; dev-2 has one row; dev-3 only connects.
    const measurement = (
      id: number,
      experimentId: string,
      clientId: string,
      timestamp: string,
      fields: Record<string, unknown>,
    ) => ({
      experiment_id: experimentId,
      id,
      device_id: `sensor-${clientId}`,
      client_id: clientId,
      timestamp,
      questions_data: {},
      annotations: [],
      macros: [],
      _commit_version: 1,
      _commit_timestamp: "2026-10-21 09:00:00",
      ...fields,
    });

    const p1 = { protocol_id: "p1", workbook_version_id: "wv1", workbook_run_id: "wr1" };
    const deviceMeasurements = [
      measurement(1, first, "dev-1", "2026-10-19 10:05:00.250", {
        ...p1,
        device_version: "2.1",
        device_battery: 80,
        latitude: 52.1,
        longitude: 5.1,
        macros: [{ id: "m1", name: "m1", filename: "m1.js" }],
        data: '{"PAR":120.5,"protocol_id":7,"time":1}',
      }),
      measurement(2, first, "dev-1", "2026-10-19 12:10:00", {
        ...p1,
        device_version: "2.1",
        macros: [
          { id: "m1", name: "m1", filename: "m1.js" },
          { id: "m2", name: "m2", filename: "m2.js" },
        ],
        data: '[{"set":[{"temperature":19.5}]},{"note":null}]',
      }),
      measurement(3, second, "dev-1", "2026-10-19 11:10:00", {
        protocol_id: "p2",
        device_version: "2.2",
        device_battery: 70,
        latitude: 52.2,
        longitude: 5.2,
        data: '{"par":130}',
      }),
      measurement(4, second, "dev-1", "2026-10-19 13:00:00", {
        protocol_id: "p2",
        device_version: "2.1",
        device_battery: 60.5,
        macros: [{ id: "m2", name: "m2", filename: "m2.js" }],
      }),
      measurement(5, second, "dev-1", "2026-10-19 13:30:00", {
        protocol_id: "p2",
        workbook_run_id: "wr2",
        device_version: "2.1",
        device_battery: 61,
        latitude: 52.3,
        longitude: 5.3,
        macros: [{ id: "m2", name: "m2", filename: "m2.js" }],
        data: '{"par":150,"phi2":null}',
      }),
      measurement(6, first, "dev-1", "2026-10-20 09:00:00", { device_version: "2.2" }),
      measurement(7, first, "dev-2", "2026-10-19 10:30:00", { device_version: "1.0" }),
    ];

    const deviceEvents = [
      ["dev-1", "connected", "2026-10-19 09:59:00.125", "s1", null],
      ["dev-1", "disconnected", "2026-10-19 12:00:00", "s1", "CONNECTION_LOST"],
      ["dev-1", "connected", "2026-10-19 12:01:00", "s2", null],
      ["dev-1", "disconnected", "2026-10-21 08:00:00", "s2", "CLIENT_INITIATED_DISCONNECT"],
      ["dev-3", "connected", "2026-10-19 07:00:00", null, null],
    ].map(([client_id, event_type, event_timestamp, session_identifier, disconnect_reason]) => ({
      client_id,
      event_type,
      event_timestamp,
      session_identifier,
      disconnect_reason,
      _commit_version: 1,
      _commit_timestamp: "2026-10-21 09:00:00",
    }));

    beforeAll(async () => {
      await admin.insert({
        table: "measurements",
        values: deviceMeasurements,
        format: "JSONEachRow",
      });
      // The feed sends id 3 again; the store counts the capture once, at its newest commit.
      await admin.insert({
        table: "measurements",
        values: [{ ...deviceMeasurements[2], device_battery: 71, _commit_version: 2 }],
        format: "JSONEachRow",
      });
      await admin.insert({
        table: "device_events",
        values: deviceEvents,
        format: "JSONEachRow",
      });
    });

    it("counts a device's rows per hour and experiment, each capture once", async () => {
      const result = await adapter.getDeviceThroughput("dev-1", [first, second], from, to, "hour");

      assertSuccess(result);
      expect(result.value).toEqual([
        { bucketStart: "2026-10-19T10:00:00.000Z", experimentId: first, count: 1 },
        { bucketStart: "2026-10-19T11:00:00.000Z", experimentId: second, count: 1 },
        { bucketStart: "2026-10-19T12:00:00.000Z", experimentId: first, count: 1 },
        { bucketStart: "2026-10-19T13:00:00.000Z", experimentId: second, count: 2 },
      ]);
    });

    it("buckets a capture before 1970 into its own hour and day", async () => {
      await admin.insert({
        table: "measurements",
        values: [measurement(8, first, "dev-4", "1969-12-31 12:30:00", { device_version: "1.0" })],
        format: "JSONEachRow",
      });
      const dayStart = "1969-12-31T00:00:00.000Z";
      const dayEnd = "1970-01-01T00:00:00.000Z";

      const [hours, days] = await Promise.all([
        adapter.getDeviceThroughput("dev-4", [first], dayStart, dayEnd, "hour"),
        adapter.getDeviceThroughput("dev-4", [first], dayStart, dayEnd, "day"),
      ]);

      assertSuccess(hours);
      assertSuccess(days);
      expect(hours.value).toEqual([
        { bucketStart: "1969-12-31T12:00:00.000Z", experimentId: first, count: 1 },
      ]);
      expect(days.value).toEqual([
        { bucketStart: "1969-12-31T00:00:00.000Z", experimentId: first, count: 1 },
      ]);
    });

    it("counts a device's rows per day", async () => {
      const result = await adapter.getDeviceThroughput("dev-1", [first, second], from, to, "day");

      assertSuccess(result);
      expect(result.value).toEqual(
        expect.arrayContaining([
          { bucketStart: "2026-10-19T00:00:00.000Z", experimentId: first, count: 2 },
          { bucketStart: "2026-10-19T00:00:00.000Z", experimentId: second, count: 3 },
        ]),
      );
      expect(result.value).toHaveLength(2);
    });

    it("averages the battery per hour, null where none was reported", async () => {
      const result = await adapter.getDeviceBatterySeries(
        "dev-1",
        [first, second],
        from,
        to,
        "hour",
      );

      assertSuccess(result);
      expect(result.value).toEqual([
        { bucketStart: "2026-10-19T10:00:00.000Z", averageBattery: 80 },
        { bucketStart: "2026-10-19T11:00:00.000Z", averageBattery: 71 },
        { bucketStart: "2026-10-19T12:00:00.000Z", averageBattery: null },
        { bucketStart: "2026-10-19T13:00:00.000Z", averageBattery: 60.75 },
      ]);
    });

    it("groups the payload profile and counts what each group carries", async () => {
      const result = await adapter.getDevicePayloadBreakdown("dev-1", [first, second], from, to);

      assertSuccess(result);
      const row = (deviceVersion: string, protocolId: string, workbookRunId: string | null) => ({
        deviceVersion,
        protocolId,
        workbookVersionId: protocolId === "p1" ? "wv1" : null,
        workbookRunId,
      });
      expect(result.value).toHaveLength(4);
      expect(result.value).toEqual(
        expect.arrayContaining([
          { ...row("2.1", "p1", "wr1"), count: 2, withGps: 1, withBattery: 1 },
          { ...row("2.2", "p2", null), count: 1, withGps: 1, withBattery: 1 },
          { ...row("2.1", "p2", null), count: 1, withGps: 0, withBattery: 1 },
          { ...row("2.1", "p2", "wr2"), count: 1, withGps: 1, withBattery: 1 },
        ]),
      );
    });

    it("counts each macro a row carries", async () => {
      const result = await adapter.getDeviceMacroBreakdown("dev-1", [first, second], from, to);

      assertSuccess(result);
      expect(result.value).toHaveLength(2);
      expect(result.value).toEqual(
        expect.arrayContaining([
          { macroId: "m1", count: 2 },
          { macroId: "m2", count: 3 },
        ]),
      );
    });

    it("reads firmware per hour and version, so the rollback shows", async () => {
      const result = await adapter.getDeviceFirmwareHistory(
        "dev-1",
        [first, second],
        from,
        to,
        "hour",
      );

      assertSuccess(result);
      expect(result.value).toEqual([
        {
          version: "2.1",
          firstSeen: "2026-10-19T10:05:00.250Z",
          lastSeen: "2026-10-19T10:05:00.250Z",
          count: 1,
        },
        {
          version: "2.2",
          firstSeen: "2026-10-19T11:10:00.000Z",
          lastSeen: "2026-10-19T11:10:00.000Z",
          count: 1,
        },
        {
          version: "2.1",
          firstSeen: "2026-10-19T12:10:00.000Z",
          lastSeen: "2026-10-19T12:10:00.000Z",
          count: 1,
        },
        {
          version: "2.1",
          firstSeen: "2026-10-19T13:00:00.000Z",
          lastSeen: "2026-10-19T13:30:00.000Z",
          count: 2,
        },
      ]);
    });

    it("reads a device's connects and disconnects in the window, oldest first, up to the limit", async () => {
      const all = await adapter.getDeviceLifecycleEvents("dev-1", from, to, 10);
      const capped = await adapter.getDeviceLifecycleEvents("dev-1", from, to, 2);

      assertSuccess(all);
      assertSuccess(capped);
      expect(all.value).toEqual([
        {
          eventType: "connected",
          eventTimestamp: "2026-10-19T09:59:00.125Z",
          disconnectReason: null,
          sessionIdentifier: "s1",
        },
        {
          eventType: "disconnected",
          eventTimestamp: "2026-10-19T12:00:00.000Z",
          disconnectReason: "CONNECTION_LOST",
          sessionIdentifier: "s1",
        },
        {
          eventType: "connected",
          eventTimestamp: "2026-10-19T12:01:00.000Z",
          disconnectReason: null,
          sessionIdentifier: "s2",
        },
      ]);
      expect(capped.value).toEqual(all.value.slice(0, 2));
    });

    it("reads a device's newest rows in the window with their payloads, newest first", async () => {
      const result = await adapter.getDeviceRecentMeasurements(
        "dev-1",
        [first, second],
        from,
        to,
        3,
      );

      assertSuccess(result);
      expect(result.value.map(({ timestamp }) => timestamp)).toEqual([
        "2026-10-19T13:30:00.000Z",
        "2026-10-19T13:00:00.000Z",
        "2026-10-19T12:10:00.000Z",
      ]);
      expect(result.value[0]).toEqual({
        timestamp: "2026-10-19T13:30:00.000Z",
        experimentId: second,
        protocolId: "p2",
        workbookVersionId: null,
        deviceVersion: "2.1",
        battery: 61,
        latitude: 52.3,
        longitude: 5.3,
        sample: '{"par":150,"phi2":null}',
      });
      expect(result.value.map(({ sample }) => sample)).toEqual([
        '{"par":150,"phi2":null}',
        null,
        '[{"set":[{"temperature":19.5}]},{"note":null}]',
      ]);
    });

    it("lists the experiments a device's rows in the window claim", async () => {
      const result = await adapter.getDeviceExperimentIds("dev-1", { from, to });

      assertSuccess(result);
      expect(result.value.toSorted()).toEqual([first, second]);
    });

    it("reads only the given experiments' rows, before grouping them or cutting the newest", async () => {
      const [battery, newest, none] = await Promise.all([
        adapter.getDeviceBatterySeries("dev-1", [first], from, to, "hour"),
        adapter.getDeviceRecentMeasurements("dev-1", [first], from, to, 1),
        adapter.getDeviceThroughput("dev-1", [], from, to, "hour"),
      ]);

      assertSuccess(battery);
      assertSuccess(newest);
      assertSuccess(none);
      expect(battery.value).toEqual([
        { bucketStart: "2026-10-19T10:00:00.000Z", averageBattery: 80 },
        { bucketStart: "2026-10-19T12:00:00.000Z", averageBattery: null },
      ]);
      expect(newest.value.map(({ timestamp }) => timestamp)).toEqual(["2026-10-19T12:10:00.000Z"]);
      expect(none.value).toEqual([]);
    });

    it("reads a device's last data from every row, and none for one that only connected", async () => {
      const [withRows, onlyEvents, unseen] = await Promise.all([
        adapter.getDeviceLastActivity("dev-1", [first, second]),
        adapter.getDeviceLastActivity("dev-3", [first, second]),
        adapter.getDeviceLastActivity("dev-9", [first, second]),
      ]);

      assertSuccess(withRows);
      assertSuccess(onlyEvents);
      assertSuccess(unseen);
      expect(withRows.value).toEqual({ lastDataAt: "2026-10-20T09:00:00.000Z" });
      expect(onlyEvents.value).toEqual({ lastDataAt: null });
      expect(unseen.value).toEqual({ lastDataAt: null });
    });

    it("dates a device's last data by the given experiments' rows alone, and lists them all", async () => {
      const [ofSecond, ofNone, claimed] = await Promise.all([
        adapter.getDeviceLastActivity("dev-1", [second]),
        adapter.getDeviceLastActivity("dev-1", []),
        adapter.getDeviceExperimentIds("dev-1"),
      ]);

      assertSuccess(ofSecond);
      assertSuccess(ofNone);
      assertSuccess(claimed);
      expect(ofSecond.value).toEqual({ lastDataAt: "2026-10-19T13:30:00.000Z" });
      expect(ofNone.value).toEqual({ lastDataAt: null });
      expect(claimed.value.toSorted()).toEqual([first, second]);
    });

    describe("as the backend's reader", () => {
      let readerClient: ServingStoreClientService;
      let readerAdapter: ServingStoreAdapter;
      let adminClient: ServingStoreClientService;
      let adminAdapter: ServingStoreAdapter;

      const clientAs = (username: string, password: string) =>
        new ServingStoreClientService(
          new ServingStoreConfigService(
            new ConfigService({ servingStore: { url: STORE_URL, username, password } }),
          ),
        );

      beforeAll(() => {
        readerClient = clientAs(
          storeSetting("SERVING_STORE_USERNAME"),
          storeSetting("SERVING_STORE_PASSWORD"),
        );
        readerAdapter = new ServingStoreAdapter(readerClient);
        adminClient = clientAs(
          storeSetting("CLICKHOUSE_TEST_USER"),
          storeSetting("CLICKHOUSE_TEST_PASSWORD"),
        );
        adminAdapter = new ServingStoreAdapter(adminClient);
      });

      afterAll(async () => {
        await readerClient.onModuleDestroy();
        await adminClient.onModuleDestroy();
      });

      const statementsWith = async (table: string, name: string) => {
        const rows = await admin.query({
          query: `SELECT query FROM ${table} WHERE query LIKE '%${name}%' AND query NOT LIKE '%${table}%'`,
          format: "JSONEachRow",
        });
        return (await rows.json()).length;
      };

      const waitUntil = async (isDone: () => Promise<boolean>) => {
        const startedAt = Date.now();
        while (!(await isDone()) && Date.now() - startedAt < 5_000) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return Date.now() - startedAt;
      };

      it("stops a read on the store once its request gives up on it, and sends none after", async () => {
        const marker = `gave_up_${Date.now()}`;
        // Scans for minutes unless stopped, past the reader's 30 s limit. The store looks for a
        // closed connection only while it reads rows, which a scan does throughout.
        const scan = `SELECT count() AS ${marker} FROM numbers(1e11) WHERE cityHash64(number) = 0`;
        const deadline = new AbortController();

        const reading = readerClient.query(scan, {}, deadline.signal);
        const startedWithinMs = await waitUntil(
          async () => (await statementsWith("system.processes", marker)) === 1,
        );
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        deadline.abort();
        const read = await reading;
        const stoppedWithinMs = await waitUntil(
          async () => (await statementsWith("system.processes", marker)) === 0,
        );
        const after = await readerClient.query(`SELECT 1 AS ${marker}_after`, {}, deadline.signal);
        const sent = await readerClient.query(
          `SELECT 1 AS ${marker}_sent`,
          {},
          new AbortController().signal,
        );
        await admin.command({ query: "SYSTEM FLUSH LOGS" });

        expect(startedWithinMs).toBeLessThan(5_000);
        assertFailure(read);
        expect(read.error.code).toBe("STORE_CANCELLED");
        expect(stoppedWithinMs).toBeLessThan(1_000);
        assertFailure(after);
        expect(after.error.code).toBe("STORE_CANCELLED");
        assertSuccess(sent);
        expect(await statementsWith("system.query_log", `${marker}_after`)).toBe(0);
        expect(await statementsWith("system.query_log", `${marker}_sent`)).toBeGreaterThan(0);
      }, 15_000);

      it("stops a read whose answer is still arriving once its request gives up on it, and runs nothing after it", async () => {
        const marker = `still_arriving_${Date.now()}`;
        // The headers come with the first row and each later row a tenth of a second after the
        // last, as a large answer does over a slow network.
        const slowAnswer = `SELECT number AS ${marker}, sleepEachRow(0.1) FROM numbers(100)`;
        const rowByRow = { wait_end_of_query: "0", max_block_size: "1" };
        const deadline = new AbortController();
        let rowsTaken = 0;
        // Stands in for the Postgres lookup a device page makes with its first store read's rows.
        const lookUp = vi.fn();
        const takeRow = () => {
          rowsTaken += 1;
          return true;
        };
        const request = async () => {
          const read = await readerClient.stream(slowAnswer, rowByRow, takeRow, deadline.signal);
          if (read.isFailure()) {
            return read;
          }
          lookUp();
          return readerClient.query(`SELECT 1 AS ${marker}_after`, {}, deadline.signal);
        };

        const answering = request();
        await waitUntil(() => Promise.resolve(rowsTaken >= 5));
        const rowsBeforeAbort = rowsTaken;
        deadline.abort();
        const abortedAt = Date.now();
        const answer = await answering;
        const endedWithinMs = Date.now() - abortedAt;
        const stoppedWithinMs = await waitUntil(
          async () => (await statementsWith("system.processes", marker)) === 0,
        );
        await admin.command({ query: "SYSTEM FLUSH LOGS" });

        expect(rowsBeforeAbort).toBeGreaterThanOrEqual(5);
        assertFailure(answer);
        expect(answer.error.code).toBe("STORE_CANCELLED");
        expect(endedWithinMs).toBeLessThan(500);
        expect(rowsTaken).toBe(rowsBeforeAbort);
        expect(stoppedWithinMs).toBeLessThan(1_000);
        expect(lookUp).not.toHaveBeenCalled();
        expect(await statementsWith("system.query_log", `${marker}_after`)).toBe(0);
      }, 20_000);

      function answers(results: Result<unknown>[]): unknown[] {
        return results.map((result) => {
          assertSuccess(result);
          return result.value;
        });
      }

      it("answers every device read through its grants and profile as the admin does", async () => {
        const experiments = [first, second];
        const readAll = (reader: ServingStoreAdapter) =>
          Promise.all([
            reader.getDeviceLastActivity("dev-1", experiments),
            reader.getDeviceExperimentIds("dev-1", { from, to }),
            reader.getDeviceLifecycleEvents("dev-1", from, to, 10),
            reader.getDeviceThroughput("dev-1", experiments, from, to, "hour"),
            reader.getDeviceBatterySeries("dev-1", experiments, from, to, "hour"),
            reader.getDevicePayloadBreakdown("dev-1", experiments, from, to),
            reader.getDeviceMacroBreakdown("dev-1", experiments, from, to),
            reader.getDeviceFirmwareHistory("dev-1", experiments, from, to, "hour"),
            reader.getDeviceRecentMeasurements("dev-1", experiments, from, to, 3),
          ]);

        const [asAdmin, asReader] = await Promise.all([
          readAll(adminAdapter),
          readAll(readerAdapter),
        ]);

        expect(answers(asReader)).toEqual(answers(asAdmin));
      });

      it("tells through its grants whether both full reloads have passed", async () => {
        const passed = (tableName: string) =>
          admin.insert({
            table: "completed_reloads",
            values: [{ table_name: tableName, version: 1 }],
            format: "JSONEachRow",
          });
        // A fresh adapter is a task that has not asked yet.
        const ask = () => new ServingStoreAdapter(readerClient).hasDeviceEventsLoaded();

        const none = await ask();
        await passed("measurements");
        const one = await ask();
        await passed("device_events");
        const both = await ask();

        expect([none, one, both]).toEqual([success(false), success(false), success(true)]);
      });
    });
  });

  describe("an experiment's device reads", () => {
    const experiment = "devices-tab";
    const from = "2026-11-01T00:00:00.000Z";
    const to = "2026-11-02T23:59:59.000Z";

    const measurement = (
      id: number,
      experimentId: string,
      deviceId: string,
      clientId: string,
      timestamp: string,
      fields: Record<string, unknown>,
    ) => ({
      experiment_id: experimentId,
      id,
      device_id: deviceId,
      client_id: clientId,
      timestamp,
      questions_data: {},
      annotations: [],
      macros: [],
      _commit_version: 1,
      _commit_timestamp: "2026-11-03 09:00:00",
      ...fields,
    });

    // sensor-a runs fw-1, where its newer capture has no processing time, then fw-2, and has a later
    // row in another experiment. sensor-b sent capture 5 through tab-3 and again through tab-2, and
    // has a row before the window.
    const alpha = { device_name: "Alpha", device_version: "1.0" };
    const beta = { device_name: "Beta", device_version: "2.0", device_firmware: "fw-1" };
    const replacedCopy = measurement(5, experiment, "sensor-b", "tab-3", "2026-11-01 15:00:00", {
      ...beta,
      device_battery: 40,
      processed_timestamp: "2026-11-01 16:00:00",
    });
    const tabMeasurements = [
      measurement(1, experiment, "sensor-a", "tab-1", "2026-11-01 10:00:00", {
        ...alpha,
        device_firmware: "fw-1",
        device_battery: 90,
        processed_timestamp: "2026-11-01 11:00:00",
      }),
      measurement(2, experiment, "sensor-a", "tab-1", "2026-11-01 12:00:00", {
        ...alpha,
        device_firmware: "fw-1",
        device_battery: 85,
        processed_timestamp: null,
      }),
      measurement(3, experiment, "sensor-a", "tab-1", "2026-11-02 09:00:00", {
        device_name: "Alpha renamed",
        device_version: "1.1",
        device_firmware: "fw-2",
        device_battery: 70,
        processed_timestamp: "2026-11-02 10:00:00",
      }),
      measurement(4, experiment, "sensor-b", "tab-2", "2026-11-01 13:00:00", {
        ...beta,
        device_battery: 50,
        processed_timestamp: "2026-11-01 14:00:00",
      }),
      replacedCopy,
      measurement(7, experiment, "sensor-b", "tab-2", "2026-10-01 08:00:00", {
        ...beta,
        device_battery: 99,
        processed_timestamp: "2026-10-01 09:00:00",
      }),
      measurement(6, "devices-tab-other", "sensor-a", "tab-1", "2026-11-05 08:00:00", alpha),
    ];

    beforeAll(async () => {
      await admin.insert({ table: "measurements", values: tabMeasurements, format: "JSONEachRow" });
      await admin.insert({
        table: "measurements",
        values: [{ ...replacedCopy, client_id: "tab-2", device_battery: 45, _commit_version: 2 }],
        format: "JSONEachRow",
      });
      // As the writer settles a capture sent again: every client's row but the kept one is replaced.
      await admin.insert({
        table: "measurements_by_device",
        values: [
          {
            client_id: "tab-3",
            timestamp: replacedCopy.timestamp,
            id: replacedCopy.id,
            experiment_id: experiment,
            device_id: replacedCopy.device_id,
            _commit_version: 1,
            is_replaced: 1,
            _settle_version: String(BigInt(Date.now() + 60_000) * 1_000_000n),
          },
        ],
        format: "JSONEachRow",
      });
    });

    it("lists the experiment's publishers in the window, newest first, each capture once", async () => {
      const [all, capped] = await Promise.all([
        adapter.getExperimentPublishers(experiment, from, to, 10),
        adapter.getExperimentPublishers(experiment, from, to, 1),
      ]);

      assertSuccess(all);
      assertSuccess(capped);
      expect(all.value).toEqual([
        { clientId: "tab-1", count: 3, lastDataAt: "2026-11-02T09:00:00.000Z" },
        { clientId: "tab-2", count: 2, lastDataAt: "2026-11-01T15:00:00.000Z" },
      ]);
      expect(capped.value).toEqual(all.value.slice(0, 1));
    });

    it("reads each device and firmware's newest row in the window, a row never processed oldest", async () => {
      const [all, capped] = await Promise.all([
        adapter.getExperimentDeviceStats(experiment, from, to, 10),
        adapter.getExperimentDeviceStats(experiment, from, to, 1),
      ]);

      assertSuccess(all);
      assertSuccess(capped);
      expect(all.value).toEqual([
        {
          clientId: "tab-1",
          deviceName: "Alpha renamed",
          firmware: "fw-2",
          version: "1.1",
          battery: 70,
          lastReportedAt: "2026-11-02T10:00:00.000Z",
        },
        {
          clientId: "tab-2",
          deviceName: "Beta",
          firmware: "fw-1",
          version: "2.0",
          battery: 45,
          lastReportedAt: "2026-11-01T16:00:00.000Z",
        },
        {
          clientId: "tab-1",
          deviceName: "Alpha",
          firmware: "fw-1",
          version: "1.0",
          battery: 90,
          lastReportedAt: "2026-11-01T11:00:00.000Z",
        },
      ]);
      expect(capped.value).toEqual(all.value.slice(0, 1));
    });

    it("takes a device's newest row from inside the window, never a newer one outside it", async () => {
      const october = await adapter.getExperimentDeviceStats(
        experiment,
        "2026-10-01T00:00:00.000Z",
        "2026-10-31T23:59:59.000Z",
        10,
      );

      assertSuccess(october);
      expect(october.value).toEqual([
        {
          clientId: "tab-2",
          deviceName: "Beta",
          firmware: "fw-1",
          version: "2.0",
          battery: 99,
          lastReportedAt: "2026-10-01T09:00:00.000Z",
        },
      ]);
    });

    it("counts one publisher's captures in the experiment per hour or day, none for a replaced copy", async () => {
      const [hours, days, replaced] = await Promise.all([
        adapter.getExperimentDeviceSeries(experiment, "tab-1", from, to, "hour"),
        adapter.getExperimentDeviceSeries(experiment, "tab-2", from, to, "day"),
        adapter.getExperimentDeviceSeries(experiment, "tab-3", from, to, "day"),
      ]);

      assertSuccess(hours);
      assertSuccess(days);
      assertSuccess(replaced);
      expect(hours.value).toEqual([
        { bucketStart: "2026-11-01T10:00:00.000Z", count: 1 },
        { bucketStart: "2026-11-01T12:00:00.000Z", count: 1 },
        { bucketStart: "2026-11-02T09:00:00.000Z", count: 1 },
      ]);
      expect(days.value).toEqual([{ bucketStart: "2026-11-01T00:00:00.000Z", count: 2 }]);
      expect(replaced.value).toEqual([]);
    });

    it("dates each named device's last data across every experiment, and none from a replaced copy", async () => {
      const [named, none] = await Promise.all([
        adapter.getDevicesLastActivity(["tab-1", "tab-2", "tab-3", "tab-9"]),
        adapter.getDevicesLastActivity([]),
      ]);

      assertSuccess(named);
      assertSuccess(none);
      expect(named.value).toEqual(
        new Map([
          ["tab-1", "2026-11-05T08:00:00.000Z"],
          ["tab-2", "2026-11-01T15:00:00.000Z"],
        ]),
      );
      expect(none.value).toEqual(new Map());
    });

    it("dates a device from the hourly totals and the last days' rows, and reads whole only one neither knows", async () => {
      const hourAgo = new Date(Math.floor(Date.now() / 1000) * 1000 - 3_600_000).toISOString();
      const storeTime = (iso: string) => iso.slice(0, 19).replace("T", " ");
      const capture = (id: number, clientId: string, timestamp: string) =>
        measurement(id, "devices-activity", `sensor-${clientId}`, clientId, timestamp, {});
      const insert = (values: ReturnType<typeof capture>[]) =>
        admin.insert({ table: "measurements", values, format: "JSONEachRow" });

      await insert([
        capture(1, "quiet", "2026-05-01 08:00:00"),
        capture(2, "busy", "2026-05-01 08:00:00"),
      ]);
      await admin.command({ query: "SYSTEM REFRESH VIEW metrics_client_totals" });
      await admin.command({ query: "SYSTEM WAIT VIEW metrics_client_totals" });
      await insert([
        capture(3, "busy", storeTime(hourAgo)),
        capture(4, "new", "2026-04-01 08:00:00"),
      ]);
      const query = vi.spyOn(client, "query");

      const known = await adapter.getDevicesLastActivity(["quiet", "busy"]);
      const readsOfKnown = query.mock.calls.length;
      const all = await adapter.getDevicesLastActivity(["quiet", "busy", "new", "never"]);

      assertSuccess(known);
      assertSuccess(all);
      const dated: [string, string][] = [
        ["quiet", "2026-05-01T08:00:00.000Z"],
        ["busy", hourAgo],
      ];
      expect(known.value).toEqual(new Map(dated));
      expect(readsOfKnown).toBe(1);
      expect(all.value).toEqual(new Map([...dated, ["new", "2026-04-01T08:00:00.000Z"]]));
      expect(query.mock.calls.at(-1)?.[0]).toContain("devices = ['new', 'never']");
    });

    it("dates a device whose capture was sent again through another client by its own remaining rows, not the totals", async () => {
      const at = (hoursAgo: number) =>
        new Date(Math.floor(Date.now() / 1000) * 1000 - hoursAgo * 3_600_000).toISOString();
      const storeTime = (iso: string) => iso.slice(0, 19).replace("T", " ");
      const capture = (id: number, clientId: string, timestamp: string, version = 1) => ({
        ...measurement(id, "devices-resent", `sensor-${String(id)}`, clientId, timestamp, {}),
        _commit_version: version,
      });
      // The capture was first sent by `first` and again by B: the writer replaces the first copy.
      const sendAgain = async (id: number, first: string, timestamp: string) => {
        await admin.insert({
          table: "measurements",
          values: [capture(id, "resend-b", timestamp, 2)],
          format: "JSONEachRow",
        });
        await admin.insert({
          table: "measurements_by_device",
          values: [
            {
              client_id: first,
              timestamp,
              id,
              experiment_id: "devices-resent",
              device_id: `sensor-${String(id)}`,
              _commit_version: 1,
              is_replaced: 1,
              _settle_version: String(BigInt(Date.now() + 60_000) * 1_000_000n),
            },
          ],
          format: "JSONEachRow",
        });
      };
      const earlier = storeTime(at(3));
      const resentAt = storeTime(at(1));

      await admin.insert({
        table: "measurements",
        values: [
          capture(31, "resend-a", earlier),
          capture(32, "resend-a", resentAt),
          capture(33, "resend-old", "2026-03-01 08:00:00"),
          capture(34, "resend-old", resentAt),
        ],
        format: "JSONEachRow",
      });
      await admin.command({ query: "SYSTEM REFRESH VIEW metrics_client_totals" });
      await admin.command({ query: "SYSTEM WAIT VIEW metrics_client_totals" });
      await sendAgain(32, "resend-a", resentAt);
      await sendAgain(34, "resend-old", resentAt);

      const result = await adapter.getDevicesLastActivity(["resend-a", "resend-old", "resend-b"]);

      assertSuccess(result);
      expect(result.value).toEqual(
        new Map([
          ["resend-a", `${earlier.replace(" ", "T")}.000Z`],
          ["resend-b", `${resentAt.replace(" ", "T")}.000Z`],
          ["resend-old", "2026-03-01T08:00:00.000Z"],
        ]),
      );
    });

    describe("over named devices", () => {
      const devices = ["tab-1", "tab-2", "tab-3"];
      const byBucketAndClient = (rows: { bucketStart: string | null; clientId: string | null }[]) =>
        rows.toSorted((a, b) =>
          `${a.bucketStart}${a.clientId}`.localeCompare(`${b.bucketStart}${b.clientId}`),
        );

      beforeAll(async () => {
        const events = [
          ["tab-1", "connected", "2026-11-01 09:00:00", "s1", null],
          ["tab-1", "disconnected", "2026-11-01 18:00:00", "s1", "CONNECTION_LOST"],
          ["tab-2", "connected", "2026-11-01 12:30:00", "s7", null],
          ["tab-1", "connected", "2026-11-03 08:00:00", "s2", null],
          ["tab-9", "connected", "2026-11-01 10:00:00", "s9", null],
        ].map(
          ([client_id, event_type, event_timestamp, session_identifier, disconnect_reason]) => ({
            client_id,
            event_type,
            event_timestamp,
            session_identifier,
            disconnect_reason,
            _commit_version: 1,
            _commit_timestamp: "2026-11-03 09:00:00",
          }),
        );
        await admin.insert({ table: "device_events", values: events, format: "JSONEachRow" });
      });

      it("counts each device's rows per bucket, none for a replaced copy, up to the limit", async () => {
        const [all, capped] = await Promise.all([
          adapter.getDevicesThroughput(devices, from, to, "day", 10),
          adapter.getDevicesThroughput(devices, from, to, "day", 1),
        ]);

        assertSuccess(all);
        assertSuccess(capped);
        expect(byBucketAndClient(all.value)).toEqual([
          { bucketStart: "2026-11-01T00:00:00.000Z", clientId: "tab-1", count: 2 },
          { bucketStart: "2026-11-01T00:00:00.000Z", clientId: "tab-2", count: 2 },
          { bucketStart: "2026-11-02T00:00:00.000Z", clientId: "tab-1", count: 1 },
        ]);
        expect(capped.value).toHaveLength(1);
        expect(capped.value[0].bucketStart).toBe("2026-11-01T00:00:00.000Z");
      });

      it("counts the devices' rows per bucket and experiment, in every experiment", async () => {
        const result = await adapter.getDevicesDataByExperiment(
          devices,
          "2026-10-30T00:00:00.000Z",
          "2026-11-06T00:00:00.000Z",
          "day",
          10,
        );

        assertSuccess(result);
        expect(result.value).toEqual([
          { bucketStart: "2026-11-01T00:00:00.000Z", experimentId: experiment, count: 4 },
          { bucketStart: "2026-11-02T00:00:00.000Z", experimentId: experiment, count: 1 },
          { bucketStart: "2026-11-05T00:00:00.000Z", experimentId: "devices-tab-other", count: 1 },
        ]);
      });

      it("reads each device's versions in the window, newest sighting first, up to the limit", async () => {
        const [all, capped] = await Promise.all([
          adapter.getDevicesFirmware(devices, from, to, 10),
          adapter.getDevicesFirmware(devices, from, to, 2),
        ]);

        assertSuccess(all);
        assertSuccess(capped);
        expect(all.value).toEqual([
          { clientId: "tab-1", version: "1.1", lastSeen: "2026-11-02T09:00:00.000Z" },
          { clientId: "tab-2", version: "2.0", lastSeen: "2026-11-01T15:00:00.000Z" },
          { clientId: "tab-1", version: "1.0", lastSeen: "2026-11-01T12:00:00.000Z" },
        ]);
        expect(capped.value).toEqual(all.value.slice(0, 2));
      });

      it("reads the devices' events in the window, newest first, up to the limit", async () => {
        const [all, capped] = await Promise.all([
          adapter.getDevicesLifecycleEvents(devices, from, to, 10),
          adapter.getDevicesLifecycleEvents(devices, from, to, 2),
        ]);

        assertSuccess(all);
        assertSuccess(capped);
        expect(all.value).toEqual([
          {
            clientId: "tab-1",
            eventType: "disconnected",
            eventTimestamp: "2026-11-01T18:00:00.000Z",
            disconnectReason: "CONNECTION_LOST",
          },
          {
            clientId: "tab-2",
            eventType: "connected",
            eventTimestamp: "2026-11-01T12:30:00.000Z",
            disconnectReason: null,
          },
          {
            clientId: "tab-1",
            eventType: "connected",
            eventTimestamp: "2026-11-01T09:00:00.000Z",
            disconnectReason: null,
          },
        ]);
        expect(capped.value).toEqual(all.value.slice(0, 2));
      });

      it("reads nothing for no devices", async () => {
        const reads = await Promise.all([
          adapter.getDevicesThroughput([], from, to, "day", 10),
          adapter.getDevicesDataByExperiment([], from, to, "day", 10),
          adapter.getDevicesFirmware([], from, to, 10),
          adapter.getDevicesLifecycleEvents([], from, to, 10),
        ]);

        expect(reads).toEqual([success([]), success([]), success([]), success([])]);
      });

      it("fails a read whose device list passes the store's statement limit as the store's failure", async () => {
        const many = Array.from(
          { length: 30_000 },
          (_, index) => `${"thing-".padEnd(36, "x")}${index}`,
        );

        const result = await adapter.getDevicesThroughput(many, from, to, "day", 10);

        assertFailure(result);
        expect(adapter.isStoreFailure(result.error)).toBe(true);
      });
    });
  });

  describe("a chart's rows read from the table", () => {
    const CHARTED = "chart-rows";
    const BLANKED = "chart-rows-blank";
    const WINDOWED = "chart-window";
    // Its own month, so its parts hold no other test's rows.
    const at = (second: number) => `2025-03-10 10:00:0${second}.000000`;
    const processedAt = (time: string) => `2025-03-10 ${time}.000000`;
    const capture = {
      experiment_id: CHARTED,
      device_id: "d1",
      questions_data: {},
      annotations: [],
      _commit_version: 1,
      _commit_timestamp: "2025-03-10 13:00:00",
    };
    const CAPTURES = [
      {
        ...capture,
        id: 1,
        timestamp: at(0),
        processed_timestamp: processedAt("11:00:00"),
        latitude: 1,
      },
      // Tied with 1 on the processed time and with 3 on the capture time.
      { ...capture, id: 2, timestamp: at(1), processed_timestamp: processedAt("11:00:00") },
      {
        ...capture,
        id: 3,
        timestamp: at(1),
        processed_timestamp: processedAt("11:00:00"),
        latitude: 3,
      },
      { ...capture, id: 4, timestamp: at(2), latitude: 4 },
      {
        ...capture,
        id: 5,
        timestamp: at(3),
        processed_timestamp: processedAt("11:00:05"),
        latitude: 5,
      },
      {
        ...capture,
        id: 6,
        timestamp: at(4),
        processed_timestamp: processedAt("11:00:06"),
        latitude: 6,
      },
      // Another client's capture at the same time under the same id.
      {
        ...capture,
        id: 1,
        device_id: "d2",
        timestamp: at(0),
        processed_timestamp: processedAt("11:00:01"),
        latitude: 7,
      },
      {
        ...capture,
        id: 7,
        device_id: null,
        timestamp: at(5),
        processed_timestamp: processedAt("11:00:07"),
        latitude: 8,
      },
      { ...capture, experiment_id: "chart-rows-other", id: 1, timestamp: at(0), latitude: 9 },
      { ...capture, experiment_id: BLANKED, id: 1, timestamp: at(0) },
      { ...capture, experiment_id: BLANKED, id: 2, timestamp: at(1), device_id: "" },
      { ...capture, experiment_id: BLANKED, id: 3, timestamp: at(2), device_id: null },
    ];
    // Stored again, in a second part whose processed times lie past every window read below.
    const STORED_TWICE = [
      {
        ...capture,
        id: 3,
        timestamp: at(1),
        processed_timestamp: processedAt("12:00:01"),
        latitude: 3,
        _commit_version: 2,
      },
      {
        ...capture,
        id: 5,
        timestamp: at(3),
        processed_timestamp: processedAt("12:00:00"),
        latitude: 50,
        _commit_version: 2,
      },
      // No device, spelled the other way, which the key folds into the first copy's.
      {
        ...capture,
        experiment_id: BLANKED,
        id: 2,
        timestamp: at(1),
        device_id: null,
        _commit_version: 2,
      },
      {
        ...capture,
        experiment_id: BLANKED,
        id: 3,
        timestamp: at(2),
        device_id: "",
        _commit_version: 2,
      },
    ];

    const d1: FilterCondition = { column: "device_id", operator: "equals", value: "d1" };
    const allCaptures: FilterCondition = {
      column: "timestamp",
      operator: "between",
      value: [at(0), at(9)],
    };
    const KEYS_FIRST = "IN (SELECT timestamp, id, ifNull(device_id, '')";
    const read = (params: Partial<StoreQueryParams>): StoreQueryParams => ({
      tableName: "raw_data",
      tableType: "static",
      experimentId: CHARTED,
      columns: ["id", "device_id", "measurement_time_utc", "processed_timestamp", "latitude"],
      ...params,
    });
    const sqlOf = (params: StoreQueryParams) => {
      const query = adapter.buildExperimentQuery(params);
      assertSuccess(query);
      return query.value.sql;
    };
    const idsOf = (rows: (string | null)[][]) => rows.map(([id, device]) => `${id}@${device}`);

    beforeAll(async () => {
      // The copies stay apart, as they are on a store that has not merged them yet.
      await admin.command({ query: "SYSTEM STOP MERGES store.measurements" });
      await admin.insert({ table: "measurements", values: CAPTURES, format: "JSONEachRow" });
      await admin.insert({ table: "measurements", values: STORED_TWICE, format: "JSONEachRow" });
    });

    afterAll(async () => {
      await admin.command({ query: "SYSTEM START MERGES store.measurements" });
      await admin.command({
        query: `DELETE FROM measurements WHERE experiment_id IN ('${CHARTED}', 'chart-rows-other', '${BLANKED}', '${WINDOWED}')`,
      });
    });

    it("holds each capture stored twice as two copies the store has not merged", async () => {
      const copies = await admin.query({
        query: `SELECT count() AS held, uniqExact(_part) AS parts FROM measurements WHERE experiment_id = '${CHARTED}'`,
        format: "JSONEachRow",
      });

      expect(await copies.json()).toEqual([{ held: 10, parts: 2 }]);
    });

    it.each<[string, Partial<StoreQueryParams>, string[]]>([
      [
        "one device by capture time, cut at the limit",
        { filters: [d1], ordering: { column: "measurement_time_utc", rowId: "id" }, limit: 4 },
        ["1@d1", "2@d1", "3@d1", "4@d1"],
      ],
      [
        "one device by processed time, nulls first and ties by id, from an offset",
        {
          filters: [d1],
          ordering: { column: "processed_timestamp", rowId: "id" },
          limit: 4,
          offset: 1,
        },
        ["1@d1", "2@d1", "6@d1", "5@d1"],
      ],
      [
        "one device by processed time going down, nulls last",
        {
          filters: [d1],
          ordering: { column: "processed_timestamp", direction: "DESC", rowId: "id" },
          limit: 20,
        },
        ["3@d1", "5@d1", "6@d1", "1@d1", "2@d1", "4@d1"],
      ],
      [
        "a range of capture times by a column holding nulls",
        {
          filters: [{ column: "timestamp", operator: "between", value: [at(1), at(4)] }],
          ordering: { column: "latitude", rowId: "id" },
          limit: 4,
        },
        ["2@d1", "3@d1", "4@d1", "6@d1"],
      ],
    ])(
      "returns the rows, order and cut of the keys-first statement for %s",
      async (_, params, ids) => {
        const chart = read({ ...params, isChartRead: true });
        const page = read(params);

        expect(sqlOf(chart)).not.toContain(KEYS_FIRST);
        expect(sqlOf(page)).toContain(KEYS_FIRST);
        const oneStatement = await rowsOf(chart);
        const keysFirst = await rowsOf(page);
        expect(idsOf(oneStatement.rows)).toEqual(ids);
        expect(oneStatement.rows).toEqual(keysFirst.rows);
        expect(oneStatement.truncated).toBe(keysFirst.truncated);
      },
    );

    // Two clients' captures share a time and an id, which the keys-first statement's outer sort
    // leaves in either order; the one statement sorts them by the key.
    it.each<[string, Partial<StoreQueryParams>, string[]]>([
      [
        "row ids two clients share",
        {
          filters: [{ column: "id", operator: "in", value: [1, 5, 7] }],
          ordering: { column: "measurement_time_utc", rowId: "id" },
          limit: 3,
        },
        ["1@d1", "1@d2", "5@d1"],
      ],
      [
        "every row by id, a null device among them",
        {
          filters: [{ column: "id", operator: "in", value: [1, 2, 3, 4, 5, 6, 7] }],
          ordering: { column: "measurement_time_utc", rowId: "id" },
          limit: 20,
        },
        ["1@d1", "1@d2", "2@d1", "3@d1", "4@d1", "5@d1", "6@d1", "7@null"],
      ],
    ])(
      "returns the keys-first statement's rows for %s, tied rows by key",
      async (_, params, ids) => {
        const chart = read({ ...params, isChartRead: true });

        expect(sqlOf(chart)).not.toContain(KEYS_FIRST);
        const oneStatement = await rowsOf(chart);
        const keysFirst = await rowsOf(read(params));
        const sorted = (rows: (string | null)[][]) => rows.map((row) => JSON.stringify(row)).sort();
        expect(idsOf(oneStatement.rows)).toEqual(ids);
        expect(sorted(oneStatement.rows)).toEqual(sorted(keysFirst.rows));
      },
    );

    it("returns a window of processed times that only a replaced copy lies in without that copy", async () => {
      const window: FilterCondition = {
        column: "processed_timestamp",
        operator: "between",
        value: [processedAt("11:00:05"), processedAt("11:00:06")],
      };
      const params = {
        filters: [d1, window],
        ordering: { column: "measurement_time_utc", rowId: "id" },
        limit: 20,
      };

      const { rows } = await rowsOf(read({ ...params, isChartRead: true }));
      const keysFirst = await rowsOf(read(params));

      expect(idsOf(rows)).toEqual(["6@d1"]);
      expect(rows).toEqual(keysFirst.rows);
    });

    it("returns a capture stored twice once, as its newest copy", async () => {
      const { rows } = await rowsOf(
        read({
          filters: [d1, { column: "id", operator: "in", value: [3, 5] }],
          ordering: { column: "measurement_time_utc", rowId: "id" },
          limit: 20,
          isChartRead: true,
        }),
      );

      expect(rows).toEqual([
        ["3", "d1", "2025-03-10T10:00:01.000Z", "2025-03-10T12:00:01.000Z", "3.0"],
        ["5", "d1", "2025-03-10T10:00:03.000Z", "2025-03-10T12:00:00.000Z", "50.0"],
      ]);
    });

    it("counts a filtered chart's rows as the view counts them", async () => {
      const counted = (params: StoreQueryParams) => {
        const query = adapter.buildExperimentQuery(params);
        assertSuccess(query);
        return adapter.executeQuery(adapter.countQuery(query.value));
      };
      const chart = read({ filters: [d1], isChartRead: true });

      const fromTable = await counted(chart);
      const fromView = await counted(read({ filters: [d1] }));

      expect(sqlOf(chart)).toContain("PREWHERE device_id = 'd1'");
      assertSuccess(fromTable);
      assertSuccess(fromView);
      expect(fromTable.value.rows).toEqual([["6"]]);
      expect(fromTable.value.rows).toEqual(fromView.value.rows);
    });

    // The key holds no device as '', so a filter that tells null from '' must wait for FINAL to
    // pick the newest copy; before it, the replaced copy's spelling would match.
    it.each<[string, FilterCondition, string[]]>([
      ["no device", { column: "device_id", operator: "equals", value: "" }, ["3@"]],
      [
        "every device but one",
        { column: "device_id", operator: "not_equals", value: "d1" },
        ["3@"],
      ],
      [
        "a list holding no device",
        { column: "device_id", operator: "in", value: ["d1", ""] },
        ["1@d1", "3@"],
      ],
    ])(
      "returns the newest copies for %s, where copies differ between null and ''",
      async (_, filter, ids) => {
        const params = { experimentId: BLANKED, filters: [allCaptures, filter] };
        const chart = read({ ...params, isChartRead: true });
        const counted = async (counting: StoreQueryParams) => {
          const query = adapter.buildExperimentQuery(counting);
          assertSuccess(query);
          const count = await adapter.executeQuery(adapter.countQuery(query.value));
          assertSuccess(count);
          return count.value.rows;
        };
        const byId = (rows: (string | null)[][]) => idsOf(rows).sort();

        expect(sqlOf(chart)).toMatch(/\nPREWHERE timestamp [^\n]+\nWHERE [^\n]+device_id/);
        const fromTable = await rowsOf(chart);
        const fromView = await rowsOf(read(params));
        expect(byId(fromTable.rows)).toEqual(ids);
        expect(byId(fromView.rows)).toEqual(ids);
        expect(await counted(chart)).toEqual([[String(ids.length)]]);
      },
    );

    describe("of a macro and of an upload table", () => {
      const TABLES = "chart-tables";
      // Its own month, so its parts hold no other test's rows.
      const tableAt = (second: number) => `2025-05-10 10:00:0${second}.000000`;
      const result = {
        experiment_id: TABLES,
        macro_id: "m1",
        macro_filename: "a.js",
        device_id: "d1",
        questions_data: {},
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2025-05-10 13:00:00",
      };
      const RESULTS = [
        { ...result, id: 1, raw_id: 1, timestamp: tableAt(0), latitude: 1 },
        { ...result, id: 2, raw_id: 2, timestamp: tableAt(1), latitude: 2 },
        // Another client's capture at the same time under the same id.
        { ...result, id: 2, raw_id: 2, timestamp: tableAt(1), device_id: "d2", latitude: 3 },
        { ...result, id: 4, raw_id: 4, timestamp: tableAt(2), device_id: null, latitude: 4 },
        { ...result, id: 5, raw_id: 5, timestamp: tableAt(3), device_id: "", latitude: 5 },
        { ...result, id: 6, raw_id: 1, timestamp: tableAt(0), macro_id: "m2", latitude: 6 },
      ];
      // Stored again in a second part: a newer value, and no device spelled the other way.
      const RESULTS_AGAIN = [
        { ...result, id: 2, raw_id: 2, timestamp: tableAt(1), latitude: 20, _commit_version: 2 },
        {
          ...result,
          id: 4,
          raw_id: 4,
          timestamp: tableAt(2),
          device_id: "",
          latitude: 4,
          _commit_version: 2,
        },
        {
          ...result,
          id: 5,
          raw_id: 5,
          timestamp: tableAt(3),
          device_id: null,
          latitude: 5,
          _commit_version: 2,
        },
      ];
      const uploaded = {
        experiment_id: TABLES,
        upload_table_id: "t1",
        _commit_version: 1,
        _commit_timestamp: "2025-05-10 13:00:00",
      };
      const UPLOADED = [
        { ...uploaded, id: 1, uploaded_at: tableAt(0), upload_id: "u1" },
        { ...uploaded, id: 2, uploaded_at: tableAt(0), upload_id: "u1" },
        // A later upload's rows under the same ids.
        { ...uploaded, id: 1, uploaded_at: tableAt(1), upload_id: "u2" },
        { ...uploaded, id: 2, uploaded_at: tableAt(1), upload_id: "u2" },
        { ...uploaded, id: 1, uploaded_at: tableAt(0), upload_table_id: "t2", upload_id: "u3" },
      ];
      const UPLOADED_AGAIN = [
        { ...uploaded, id: 2, uploaded_at: tableAt(0), upload_id: "u9", _commit_version: 2 },
      ];

      const ofMacro = (params: Partial<StoreQueryParams>): StoreQueryParams => ({
        tableName: "m1",
        tableType: "macro",
        experimentId: TABLES,
        columns: ["id", "device_id", "latitude"],
        ...params,
      });
      const ofUpload = (params: Partial<StoreQueryParams>): StoreQueryParams => ({
        tableName: "t1",
        tableType: "upload",
        experimentId: TABLES,
        columns: ["id", "upload_id"],
        ...params,
      });

      beforeAll(async () => {
        await admin.command({ query: "SYSTEM STOP MERGES store.macro_results" });
        await admin.command({ query: "SYSTEM STOP MERGES store.uploads" });
        await admin.insert({ table: "macro_results", values: RESULTS, format: "JSONEachRow" });
        await admin.insert({
          table: "macro_results",
          values: RESULTS_AGAIN,
          format: "JSONEachRow",
        });
        await admin.insert({ table: "uploads", values: UPLOADED, format: "JSONEachRow" });
        await admin.insert({ table: "uploads", values: UPLOADED_AGAIN, format: "JSONEachRow" });
      });

      afterAll(async () => {
        await admin.command({ query: "SYSTEM START MERGES store.macro_results" });
        await admin.command({ query: "SYSTEM START MERGES store.uploads" });
        await admin.command({
          query: `DELETE FROM macro_results WHERE experiment_id = '${TABLES}'`,
        });
        await admin.command({ query: `DELETE FROM uploads WHERE experiment_id = '${TABLES}'` });
      });

      it("holds the rows stored twice as copies the store has not merged", async () => {
        const parts = await admin.query({
          query: `SELECT 'macro_results' AS held, uniqExact(_part) AS parts FROM macro_results WHERE experiment_id = '${TABLES}' UNION ALL SELECT 'uploads' AS held, uniqExact(_part) AS parts FROM uploads WHERE experiment_id = '${TABLES}'`,
          format: "JSONEachRow",
        });

        expect(await parts.json()).toEqual(
          expect.arrayContaining([
            { held: "macro_results", parts: 2 },
            { held: "uploads", parts: 2 },
          ]),
        );
      });

      it.each<[string, StoreQueryParams, string[]]>([
        [
          "a macro's devices by a value a newer copy changed, cut at the limit",
          ofMacro({
            filters: [{ column: "device_id", operator: "in", value: ["d1", "d2"] }],
            ordering: { column: "latitude", direction: "DESC", rowId: "id" },
            limit: 2,
          }),
          ["2@d1", "2@d2"],
        ],
        [
          "an upload table's rows by id, by a value a newer copy changed",
          ofUpload({
            filters: [{ column: "id", operator: "in", value: [1, 2] }],
            ordering: { column: "upload_id", direction: "DESC", rowId: "id" },
            limit: 3,
          }),
          ["2@u9", "1@u2", "2@u2"],
        ],
      ])(
        "returns the rows, order and cut of the keys-first statement for %s",
        async (_, params, ids) => {
          const chart = { ...params, isChartRead: true };

          expect(sqlOf(chart)).not.toContain("IN (SELECT");
          const oneStatement = await rowsOf(chart);
          const keysFirst = await rowsOf(params);
          expect(idsOf(oneStatement.rows)).toEqual(ids);
          expect(oneStatement.rows).toEqual(keysFirst.rows);
          expect(oneStatement.truncated).toBe(keysFirst.truncated);
        },
      );

      it.each<[string, StoreQueryParams, string[]]>([
        [
          "a macro's raw ids by capture time",
          ofMacro({
            filters: [{ column: "raw_id", operator: "in", value: [1, 2] }],
            ordering: { column: "timestamp", rowId: "id" },
            limit: 3,
          }),
          ["1@d1", "2@d1", "2@d2"],
        ],
        [
          "an upload table's range of upload times by id",
          ofUpload({
            filters: [
              { column: "uploaded_at", operator: "between", value: [tableAt(0), tableAt(1)] },
            ],
            ordering: { column: "id", rowId: "id" },
            limit: 3,
          }),
          ["1@u1", "1@u2", "2@u9"],
        ],
      ])(
        "returns the keys-first statement's rows for %s, tied rows by key",
        async (_, params, ids) => {
          const chart = { ...params, isChartRead: true };
          const sorted = (rows: (string | null)[][]) =>
            rows.map((row) => JSON.stringify(row)).sort();

          expect(sqlOf(chart)).not.toContain("IN (SELECT");
          const oneStatement = await rowsOf(chart);
          const keysFirst = await rowsOf(params);
          expect(idsOf(oneStatement.rows)).toEqual(ids);
          expect(sorted(oneStatement.rows)).toEqual(sorted(keysFirst.rows));
        },
      );

      it.each<[string, StoreQueryParams, string, string[]]>([
        [
          "a macro filtered again by itself",
          ofMacro({
            filters: [{ column: "macro_id", operator: "equals", value: "m1" }],
            ordering: { column: "latitude", direction: "DESC", rowId: "id" },
            limit: 3,
          }),
          "IN (SELECT ifNull(macro_id, '')",
          ["2@d1", "5@null", "4@"],
        ],
        [
          "an upload table filtered again by itself",
          ofUpload({
            filters: [{ column: "upload_table_id", operator: "equals", value: "t1" }],
            ordering: { column: "upload_id", direction: "DESC", rowId: "id" },
            limit: 2,
          }),
          "IN (SELECT ifNull(upload_table_id, '')",
          ["2@u9", "1@u2"],
        ],
      ])("finds the keys first for %s, as the page does", async (_, params, keysFirst, ids) => {
        const chart = { ...params, isChartRead: true };

        expect(sqlOf(chart)).toContain(keysFirst);
        const fromTable = await rowsOf(chart);
        const fromView = await rowsOf(params);
        expect(idsOf(fromTable.rows)).toEqual(ids);
        expect(fromTable.rows).toEqual(fromView.rows);
        expect(fromTable.truncated).toBe(fromView.truncated);
      });

      it("returns a macro's newest copies for no device, where copies differ between null and ''", async () => {
        const params = ofMacro({
          filters: [{ column: "device_id", operator: "equals", value: "" }],
        });
        const chart = { ...params, isChartRead: true };

        expect(sqlOf(chart)).not.toMatch(/PREWHERE[^\n]*device_id/);
        expect(idsOf((await rowsOf(chart)).rows)).toEqual(["4@"]);
        expect(idsOf((await rowsOf(params)).rows)).toEqual(["4@"]);
      });

      it.each<[string, StoreQueryParams, string]>([
        ["a macro's page", ofMacro({}), "ifNull(macro_id, '')"],
        ["a macro's chart", ofMacro({ isChartRead: true }), "ifNull(macro_id, '')"],
        ["an upload table's page", ofUpload({}), "ifNull(upload_table_id, '')"],
        ["an upload table's chart", ofUpload({ isChartRead: true }), "ifNull(upload_table_id, '')"],
      ])("narrows %s to its own rows by the sorting key", async (_, params, heldKey) => {
        const plan = await admin.query({
          query: `EXPLAIN indexes = 1 ${sqlOf(params)}`,
          format: "JSONEachRow",
        });
        const steps = (await plan.json<{ explain: string }>()).map(({ explain }) => explain.trim());
        const primaryKey = steps.slice(steps.indexOf("PrimaryKey"));

        expect(primaryKey.slice(0, primaryKey.indexOf("Keys:") + 3)).toEqual([
          "PrimaryKey",
          "Keys:",
          "experiment_id",
          heldKey,
        ]);
      });
    });

    describe("of a window of processed times", () => {
      const dayAt = (time: string) => `2025-04-10 ${time}.000000`;
      const captured = (second: number, processed: string, version = 1) => ({
        experiment_id: WINDOWED,
        id: second,
        device_id: "d1",
        timestamp: dayAt(`10:00:0${second}`),
        processed_timestamp: dayAt(processed),
        questions_data: {},
        annotations: [],
        _commit_version: version,
        _commit_timestamp: "2025-04-10 13:00:00",
      });
      // Each inserted as a part of one granule.
      const PARTS = [
        [captured(0, "11:00:00"), captured(1, "11:00:00"), captured(2, "11:00:00")],
        // Captured and processed after the window's part, so no key of it reaches this one.
        [captured(7, "13:00:00"), captured(8, "13:00:00")],
        // A newer copy of capture 1, processed after the window.
        [captured(1, "12:00:00", 2)],
      ];
      const window: FilterCondition = {
        column: "processed_timestamp",
        operator: "between",
        value: [dayAt("11:00:00"), dayAt("11:59:59")],
      };
      // A month no other test writes, so the plan counts only these parts.
      const capturedThatDay: FilterCondition = {
        column: "timestamp",
        operator: "between",
        value: [dayAt("00:00:00"), dayAt("23:59:59")],
      };

      beforeAll(async () => {
        await admin.command({ query: "SYSTEM STOP MERGES store.macro_results" });
        for (const part of PARTS) {
          await admin.insert({ table: "measurements", values: part, format: "JSONEachRow" });
          const results = part.map((row) => ({ ...row, raw_id: row.id, macro_id: "m1" }));
          await admin.insert({ table: "macro_results", values: results, format: "JSONEachRow" });
        }
      });

      afterAll(async () => {
        await admin.command({ query: "SYSTEM START MERGES store.macro_results" });
        await admin.command({
          query: `DELETE FROM macro_results WHERE experiment_id = '${WINDOWED}'`,
        });
      });

      // The index keeps the window's part; FINAL reads the part holding capture 1's newer copy too,
      // since its key meets that part's, and the later part not at all.
      it.each<[string, Pick<StoreQueryParams, "tableName" | "tableType">]>([
        ["measurements", { tableName: "raw_data", tableType: "static" }],
        ["macro_results", { tableName: "m1", tableType: "macro" }],
      ])(
        "reads from %s only the granules the window can meet, without a replaced copy",
        async (_, table) => {
          const params: StoreQueryParams = {
            ...table,
            experimentId: WINDOWED,
            columns: ["id"],
            filters: [capturedThatDay, window],
            isChartRead: true,
          };
          const plan = await admin.query({
            query: `EXPLAIN indexes = 1 ${sqlOf(params)}`,
            format: "JSONEachRow",
          });
          const steps = (await plan.json<{ explain: string }>()).map(({ explain }) =>
            explain.trim(),
          );
          const granulesAfter = (step: string) =>
            steps.slice(steps.indexOf(step)).find((line) => line.startsWith("Granules:"));

          expect(granulesAfter("PrimaryKey")).toBe("Granules: 3/3");
          expect(granulesAfter("PrimaryKeyExpand")).toBe("Granules: 2/1");
          const { rows } = await rowsOf(params);
          expect(rows.map(([id]) => id).sort()).toEqual(["0", "2"]);
        },
      );
    });
  });

  describe("a page's read of a path into a payload", () => {
    const PATHS = "payload-paths";
    const ELSEWHERE = "payload-paths-elsewhere";
    // Its own month, so its parts hold no other test's rows.
    const at = (second: number) => `2025-06-10 10:00:0${second}.000000`;
    const output = (device: string, par: number) => ({
      macro_output: { PAR: par, device },
      macro_output_text: JSON.stringify({ PAR: par, device }),
    });
    const area = (value: number) => ({
      uploaded_data: { Area: value },
      uploaded_data_text: JSON.stringify({ Area: value }),
    });
    const result = {
      experiment_id: PATHS,
      macro_id: "pm1",
      questions_data: {},
      annotations: [],
      _commit_version: 1,
      _commit_timestamp: "2025-06-10 13:00:00",
    };
    const uploaded = {
      experiment_id: PATHS,
      upload_table_id: "pt1",
      _commit_version: 1,
      _commit_timestamp: "2025-06-10 13:00:00",
    };
    const RESULTS = [
      { ...result, id: 1, raw_id: 1, timestamp: at(0), ...output("dev-a", 3) },
      { ...result, id: 2, raw_id: 2, timestamp: at(1), ...output("dev-old", 1) },
      { ...result, id: 3, raw_id: 3, timestamp: at(2), ...output("dev-b", 3) },
      { ...result, id: 4, raw_id: 4, timestamp: at(3), ...output("dev-a", 2) },
      { ...result, id: 5, raw_id: 1, timestamp: at(0), macro_id: "pm2", ...output("dev-c", 9) },
      {
        ...result,
        experiment_id: ELSEWHERE,
        id: 6,
        raw_id: 1,
        timestamp: at(0),
        ...output("dev-z", 0),
      },
    ];
    const UPLOADED = [
      { ...uploaded, id: 1, uploaded_at: at(0), ...area(2.5) },
      { ...uploaded, id: 2, uploaded_at: at(1), ...area(1) },
      { ...uploaded, id: 3, uploaded_at: at(2), ...area(7) },
      { ...uploaded, upload_table_id: "pt2", id: 4, uploaded_at: at(0), ...area(9) },
      { ...uploaded, experiment_id: ELSEWHERE, id: 5, uploaded_at: at(0), ...area(0.5) },
    ];
    // Newer copies in a second part, which replace the first copies' values.
    const REPLACED = [
      { ...result, id: 2, raw_id: 2, timestamp: at(1), ...output("dev-b", 5), _commit_version: 2 },
    ];
    const UPLOADED_AGAIN = [
      { ...uploaded, id: 2, uploaded_at: at(1), ...area(4), _commit_version: 2 },
    ];

    const ofMacro = (params: Partial<StoreQueryParams>): StoreQueryParams => ({
      tableName: "pm1",
      tableType: "macro",
      experimentId: PATHS,
      variants: [
        {
          columnName: "macro_output",
          schema: "OBJECT<PAR: BIGINT, device: STRING>",
          suffix: "output",
        },
      ],
      ...params,
    });
    const ofUpload = (params: Partial<StoreQueryParams>): StoreQueryParams => ({
      tableName: "pt1",
      tableType: "upload",
      experimentId: PATHS,
      variants: [{ columnName: "uploaded_data", schema: "OBJECT<Area: DOUBLE>", suffix: "upload" }],
      ...params,
    });
    /** The same statement through the view, as the read was written before it took the table. */
    const throughView = (query: StoreQuery): StoreQuery => ({
      sql: [MACRO_RESULTS_TABLE, UPLOADS_TABLE].reduce(
        (sql, { table, view }) =>
          sql.replaceAll(`FROM ${table} FINAL`, `FROM ${view}(experiment = '${PATHS}')`),
        query.sql.replaceAll(` AND experiment_id = '${PATHS}'`, ""),
      ),
      columns: query.columns,
    });

    beforeAll(async () => {
      await admin.command({ query: "SYSTEM STOP MERGES store.macro_results" });
      await admin.command({ query: "SYSTEM STOP MERGES store.uploads" });
      await admin.insert({ table: "macro_results", values: RESULTS, format: "JSONEachRow" });
      await admin.insert({ table: "macro_results", values: REPLACED, format: "JSONEachRow" });
      await admin.insert({ table: "uploads", values: UPLOADED, format: "JSONEachRow" });
      await admin.insert({ table: "uploads", values: UPLOADED_AGAIN, format: "JSONEachRow" });
    });

    afterAll(async () => {
      await admin.command({ query: "SYSTEM START MERGES store.macro_results" });
      await admin.command({ query: "SYSTEM START MERGES store.uploads" });
      for (const table of ["macro_results", "uploads"]) {
        await admin.command({
          query: `DELETE FROM ${table} WHERE experiment_id IN ('${PATHS}', '${ELSEWHERE}')`,
        });
      }
    });

    it.each<[string, StoreQueryParams, (string | null)[][]]>([
      [
        "a macro field's distinct values",
        ofMacro({
          columns: ["device"],
          distinct: true,
          ordering: { column: "device" },
          limit: 201,
        }),
        [["dev-a"], ["dev-b"]],
      ],
      [
        "a macro's page sorted by a field, cut inside a tie",
        ofMacro({
          columns: ["id", "PAR"],
          ordering: { column: "PAR", direction: "DESC", rowId: "id" },
          limit: 2,
          offset: 2,
        }),
        [
          ["3", "3"],
          ["4", "2"],
        ],
      ],
      [
        "an upload field's distinct values",
        ofUpload({ columns: ["Area"], distinct: true, ordering: { column: "Area" }, limit: 201 }),
        [["2.5"], ["4.0"], ["7.0"]],
      ],
      [
        "an upload table's page sorted by a field",
        ofUpload({
          columns: ["id", "Area"],
          ordering: { column: "Area", rowId: "id" },
          limit: 2,
          offset: 1,
        }),
        [
          ["2", "4.0"],
          ["3", "7.0"],
        ],
      ],
    ])("reads %s from the table, as the view did", async (_, params, rows) => {
      const query = adapter.buildExperimentQuery(params);
      assertSuccess(query);

      expect(query.value.sql).toMatch(/\nFROM (macro_results|uploads) FINAL\n/);
      expect(query.value.sql).not.toContain("(experiment = ");
      expect(query.value.experiment).toBe(PATHS);
      const fromTable = await adapter.executeQuery(query.value);
      const fromView = await adapter.executeQuery(throughView(query.value));
      assertSuccess(fromTable);
      assertSuccess(fromView);
      expect(fromTable.value.rows).toEqual(rows);
      expect(fromTable.value.rows).toEqual(fromView.value.rows);
    });

    it.each<[string, StoreQueryParams, string]>([
      [
        "a macro's rows filtered by a field a newer copy changed",
        ofMacro({
          columns: ["id"],
          filters: [{ column: "device", operator: "equals", value: "dev-b" }],
        }),
        "2",
      ],
      [
        "an upload table's rows filtered by a field a newer copy changed",
        ofUpload({
          columns: ["id"],
          filters: [{ column: "Area", operator: "greater_than", value: 3 }],
        }),
        "2",
      ],
    ])("counts %s from the table, as the view did", async (_, params, total) => {
      const query = adapter.buildExperimentQuery(params);
      assertSuccess(query);
      const counted = adapter.countQuery(query.value);

      expect(counted.sql).toMatch(/\nFROM (macro_results|uploads) FINAL\n/);
      expect(counted.experiment).toBe(PATHS);
      const fromTable = await adapter.executeQuery(counted);
      const fromView = await adapter.executeQuery(adapter.countQuery(throughView(query.value)));
      assertSuccess(fromTable);
      assertSuccess(fromView);
      expect(fromTable.value.rows).toEqual([[total]]);
      expect(fromView.value.rows).toEqual([[total]]);
    });
  });

  describe("the reader's row policies", () => {
    let readerClient: ServingStoreClientService;
    let readerAdapter: ServingStoreAdapter;
    const chartRead: StoreQueryParams = {
      tableName: "mac1",
      tableType: "macro",
      experimentId: EXPERIMENT,
      columns: ["id"],
      isChartRead: true,
    };

    beforeAll(async () => {
      await createReader(admin);
      const config = new ConfigService({
        servingStore: { url: STORE_URL, username: POLICY_READER, password: POLICY_READER_PASSWORD },
      });
      readerClient = new ServingStoreClientService(new ServingStoreConfigService(config));
      readerAdapter = new ServingStoreAdapter(readerClient);
    });

    afterAll(async () => {
      await readerClient.onModuleDestroy();
      await dropReader(admin);
    });

    it("fail a chart read that sends no experiment, which reads with it", async () => {
      const query = readerAdapter.buildExperimentQuery(chartRead);
      assertSuccess(query);
      const reader = createClient({
        url: STORE_URL,
        username: POLICY_READER,
        password: POLICY_READER_PASSWORD,
        database: "store",
      });

      const refusal = await reader
        .query({ query: query.value.sql, format: "JSONCompactEachRow" })
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      await reader.close();
      const rows: unknown[][] = [];
      const read = await readerClient.stream(
        query.value.sql,
        { [EXPERIMENT_SETTING]: EXPERIMENT },
        (row) => rows.push(row) > 0,
      );

      expect(refusal).toMatchObject({ type: "UNKNOWN_SETTING" });
      assertSuccess(read);
      expect(rows).toHaveLength(2);
    });

    it("leave a read of the views open without the setting, as pages read", async () => {
      const rows: unknown[][] = [];
      const read = await readerClient.stream(
        `SELECT count() FROM experiment_macro_results(experiment = '${EXPERIMENT}') WHERE macro_id = 'mac1'`,
        {},
        (row) => rows.push(row) > 0,
      );

      assertSuccess(read);
      expect(rows).toEqual([[2]]);
    });

    it("keep a read to the experiment it sends, whatever its statement names", async () => {
      const rows: unknown[][] = [];
      const read = await readerClient.stream(
        "SELECT DISTINCT experiment_id FROM macro_results FINAL",
        { [EXPERIMENT_SETTING]: EXPERIMENT },
        (row) => rows.push(row) > 0,
      );
      assertSuccess(read);
      expect(rows).toEqual([[EXPERIMENT]]);

      const query = readerAdapter.buildExperimentQuery(chartRead);
      assertSuccess(query);
      const crossed = await readerAdapter.executeQuery({ ...query.value, experiment: "whole" });
      assertSuccess(crossed);
      expect(crossed.value.rows).toEqual([]);
    });

    it("keep a page's read of a path into a payload to its experiment, its statement's condition aside", async () => {
      const elsewhere = "row-policy-elsewhere";
      await admin.insert({
        table: "macro_results",
        values: [
          {
            ...MACRO_RESULTS[0],
            experiment_id: elsewhere,
            macro_output: { user_id: "another experiment's" },
            macro_output_text: '{"user_id":"another experiment\'s"}',
          },
        ],
        format: "JSONEachRow",
      });
      const query = readerAdapter.buildExperimentQuery({
        tableName: "mac1",
        tableType: "macro",
        experimentId: EXPERIMENT,
        variants: [
          { columnName: "macro_output", schema: "OBJECT<user_id: STRING>", suffix: "output" },
        ],
        columns: ["user_id"],
        distinct: true,
        ordering: { column: "user_id" },
        limit: 11,
      });
      assertSuccess(query);
      const condition = ` AND experiment_id = '${EXPERIMENT}'`;
      const unscoped = { ...query.value, sql: query.value.sql.replace(condition, "") };

      const read = await readerAdapter.executeQuery(query.value);
      const policed = await readerAdapter.executeQuery(unscoped);
      const crossed = await readerAdapter.executeQuery({ ...query.value, experiment: elsewhere });
      const unsent = await readerAdapter.executeQuery({ ...unscoped, experiment: undefined });
      await admin.command({
        query: `DELETE FROM macro_results WHERE experiment_id = '${elsewhere}'`,
      });

      expect(query.value.sql).toContain(
        `FROM macro_results FINAL\nWHERE ifNull(macro_id, '') = 'mac1'${condition}`,
      );
      expect(query.value.experiment).toBe(EXPERIMENT);
      assertSuccess(read);
      assertSuccess(policed);
      assertSuccess(crossed);
      expect(read.value.rows).toEqual([[null], ["a field, not the column"]]);
      expect(policed.value.rows).toEqual(read.value.rows);
      expect(crossed.value.rows).toEqual([]);
      assertFailure(unsent);
    });

    it("read a joined page's second table under the policy too", async () => {
      const query = readerAdapter.buildExperimentQuery({
        tableName: "mac1",
        tableType: "macro",
        experimentId: EXPERIMENT,
        columns: ["id", "matched_id"],
        ordering: { column: "id" },
        limit: 10,
        offset: 0,
        join: {
          matchColumn: "raw_id",
          toleranceMinutes: 60,
          secondary: { tableName: "mac2", tableType: "macro" },
          primaryColumns: ["id", "raw_id", "timestamp"],
          secondaryColumns: [{ name: "id", alias: "matched_id" }],
          primaryTimeColumn: "timestamp",
          primaryTimeType: "TIMESTAMP",
          secondaryTimeColumn: "timestamp",
          secondaryTimeType: "TIMESTAMP",
        },
      });
      assertSuccess(query);
      const data = await readerAdapter.executeQuery(query.value);

      assertSuccess(data);
      expect(data.value.rows).toEqual([
        ["11", "13"],
        ["12", null],
      ]);
    });

    it("leave the reader no table or view the module does not grant it", async () => {
      const grants = await admin.query({
        query: `SELECT DISTINCT table FROM system.grants WHERE user_name = '${POLICY_READER}' AND database = 'store'`,
        format: "JSONEachRow",
      });
      const granted = new Set(
        z
          .array(z.object({ table: z.string() }))
          .parse(await grants.json())
          .map(({ table }) => table),
      );
      expect([...granted].sort()).toEqual(
        [...STORE_READER_ACCESS.views, ...STORE_READER_ACCESS.tables].sort(),
      );
      const listed = await admin.query({
        query: "SELECT name FROM system.tables WHERE database = 'store' ORDER BY name",
        format: "JSONEachRow",
      });
      const names = z.array(z.object({ name: z.string() })).parse(await listed.json());
      const others = names.map(({ name }) => name).filter((name) => !granted.has(name));
      expect(others.length).toBeGreaterThan(0);

      for (const name of others) {
        const read = await readerClient.stream(
          `SELECT 1 FROM \`${name}\` LIMIT 1`,
          { [EXPERIMENT_SETTING]: EXPERIMENT },
          () => true,
        );
        expect({ name, refused: read.isFailure() }).toEqual({ name, refused: true });
      }
    });
  });
});

/** Waits out the refresh each view runs when it is made, which would miss rows inserted during it. */
async function firstRefreshes(admin: ClickHouseClient): Promise<void> {
  const views = storeRefreshedViews().length;
  for (let attempt = 0; attempt < 120; attempt++) {
    const result = await admin.query({
      query:
        "SELECT countIf(last_success_time IS NOT NULL) AS refreshed FROM system.view_refreshes WHERE database = 'store'",
      format: "JSONEachRow",
    });
    const [{ refreshed }] = await result.json<{ refreshed: number }>();
    if (Number(refreshed) === views) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The metrics views never finished their first refresh");
}

/** A time as the store takes and gives it, in UTC. */
function storeTime(time: Date): string {
  return time.toISOString().replace("T", " ").replace("Z", "");
}

const METRICS_READER = "metrics_backend_test_reader";
const METRICS_READER_PASSWORD = "metrics-backend-test";
const METRICS_READER_PROFILE = "metrics_backend_test_profile";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * The platform metrics, read as a login granted only the metrics views, with the reader's profile.
 */
describe("ServingStoreAdapter's platform metrics against a store", () => {
  // Far enough apart that their dates differ wherever the clock is.
  const now = Date.now();
  const recent = new Date(now - HOUR);
  const earlier = new Date(now - 3 * DAY);
  const older = new Date(now - 40 * DAY);
  const dateOf = (time: Date) => time.toISOString().slice(0, 10);

  let admin: ClickHouseClient;
  let client: ServingStoreClientService;
  let adapter: ServingStoreAdapter;

  beforeAll(async () => {
    const url = STORE_URL;
    admin = testStoreAdmin({ json_type_escape_dots_in_keys: 1 });
    await admin.command({ query: `DROP USER IF EXISTS ${METRICS_READER}` });
    await admin.command({ query: `DROP SETTINGS PROFILE IF EXISTS ${METRICS_READER_PROFILE}` });
    await emptyStore(admin);
    await firstRefreshes(admin);

    const committed = { _commit_version: 1, _commit_timestamp: storeTime(new Date(now)) };
    const unannotated = { questions_data: {}, annotations: [] };
    await admin.insert({
      table: "measurements",
      format: "JSONEachRow",
      values: [
        {
          ...committed,
          ...unannotated,
          experiment_id: "e1",
          id: 1,
          device_id: "d1",
          client_id: "c1",
          user_id: "u1",
          timestamp: storeTime(recent),
          timezone: "Europe/Amsterdam",
          hour_local: 14,
          protocol_id: "p1",
          workbook_run_id: "r1",
          data: '{"a":1}',
          par_readings: [150, 160],
        },
        {
          ...committed,
          ...unannotated,
          experiment_id: "e1",
          id: 2,
          device_id: "d2",
          client_id: "c2",
          user_id: "u2",
          timestamp: storeTime(earlier),
          timezone: "UTC",
          hour_local: 3,
          protocol_id: "p1",
          workbook_run_id: "r1",
          data: '{"bb":22}',
          temperature_readings: [21.5],
        },
        {
          ...committed,
          ...unannotated,
          experiment_id: "e2",
          id: 3,
          device_id: "d1",
          timestamp: storeTime(older),
          timezone: "UTC",
          hour_local: 3,
        },
      ],
    });
    await admin.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: [
        { id: 11, rawId: 1, time: recent, phi2: 0.7 },
        { id: 12, rawId: 2, time: earlier, phi2: 0.5 },
        { id: 13, rawId: 3, time: older, phi2: 0.6 },
      ].map(({ id, rawId, time, phi2 }) => ({
        ...committed,
        ...unannotated,
        experiment_id: "e1",
        id,
        raw_id: rawId,
        macro_id: "mac1",
        timestamp: storeTime(time),
        macro_output: { Phi2: phi2 },
      })),
    });
    await admin.insert({
      table: "uploads",
      format: "JSONEachRow",
      values: [
        {
          ...committed,
          experiment_id: "e1",
          id: 21,
          upload_table_id: "t1",
          uploaded_at: storeTime(recent),
          uploaded_data: { h: 1 },
        },
      ],
    });

    for (const view of storeRefreshedViews()) {
      await admin.command({ query: `SYSTEM REFRESH VIEW ${view}` });
      await admin.command({ query: `SYSTEM WAIT VIEW ${view}` });
    }

    await admin.command({
      query: `CREATE SETTINGS PROFILE ${METRICS_READER_PROFILE} SETTINGS ${STORE_READER_PROFILE}`,
    });
    await admin.command({
      query: `CREATE USER ${METRICS_READER} IDENTIFIED BY '${METRICS_READER_PASSWORD}' SETTINGS PROFILE '${METRICS_READER_PROFILE}'`,
    });
    for (const view of storeRefreshedViews()) {
      await admin.command({ query: `GRANT SELECT ON store.${view} TO ${METRICS_READER}` });
    }

    const config = new ConfigService({
      servingStore: { url, username: METRICS_READER, password: METRICS_READER_PASSWORD },
    });
    client = new ServingStoreClientService(new ServingStoreConfigService(config));
    adapter = new ServingStoreAdapter(client);
  });

  afterAll(async () => {
    await client.onModuleDestroy();
    await admin.command({ query: `DROP USER IF EXISTS ${METRICS_READER}` });
    await admin.command({ query: `DROP SETTINGS PROFILE IF EXISTS ${METRICS_READER_PROFILE}` });
    await emptyStore(admin);
    await admin.close();
  });

  it.each([
    ["the measurements", "SELECT count() FROM measurements"],
    ["the macro results", "SELECT count() FROM macro_results"],
    ["the views' refresh state", "SELECT count() FROM system.view_refreshes"],
    ["a longer time limit than its profile's", "SELECT 1 SETTINGS max_execution_time = 60"],
  ])("is refused %s", async (_name, sql) => {
    assertFailure(await client.query(sql));
  });

  it("reads the platform totals", async () => {
    const result = await adapter.getPublicPlatformTotals();

    assertSuccess(result);
    expect(result.value).toMatchObject({
      totalMeasurements: 3,
      totalVolumeBytes: 16,
      totalUploadedRows: 1,
      totalMacroExecutions: 3,
      devicesAllTime: 2,
      experimentsWithData: 2,
      firstMeasurementAt: older.toISOString(),
      lastMeasurementAt: recent.toISOString(),
    });
    expect(result.value?.computedAt).not.toBeNull();
  });

  it("reads the daily activity oldest first", async () => {
    const result = await adapter.getPublicDailyActivity(366);

    assertSuccess(result);
    expect(result.value).toEqual([
      { date: dateOf(older), measurements: 1, cumulativeMeasurements: 1, volumeBytes: 0 },
      { date: dateOf(earlier), measurements: 1, cumulativeMeasurements: 2, volumeBytes: 9 },
      { date: dateOf(recent), measurements: 1, cumulativeMeasurements: 3, volumeBytes: 7 },
    ]);
  });

  it("reads each client's total", async () => {
    const result = await adapter.getClientTotals();

    assertSuccess(result);
    expect(result.value).toEqual(
      expect.arrayContaining([
        { clientId: "c1", measurements: 1 },
        { clientId: "c2", measurements: 1 },
        { clientId: null, measurements: 1 },
      ]),
    );
    expect(result.value).toHaveLength(3);
  });

  it("reads the activity windows", async () => {
    const result = await adapter.getActivityWindows();

    assertSuccess(result);
    expect(result.value).toMatchObject({
      measurements24h: 1,
      measurements30d: 2,
      experiments30d: 1,
      contributors30d: 2,
      devices30d: 2,
      lastMeasurementAt: recent.toISOString(),
    });
  });

  it("reads the measurements by their local hour", async () => {
    const result = await adapter.getHourlyActivity();

    assertSuccess(result);
    expect(result.value).toEqual([
      { hourLocal: 3, measurements: 2 },
      { hourLocal: 14, measurements: 1 },
    ]);
  });

  it("reads the most observed parameter of each category", async () => {
    const derived = await adapter.getTopParameter("derived");
    const sensor = await adapter.getTopParameter("sensor");

    assertSuccess(derived);
    assertSuccess(sensor);
    expect(derived.value).toEqual({
      label: "Photosystem II efficiency (Phi2)",
      name: "Phi2",
      observations: 3,
      median: 0.6,
    });
    expect(sensor.value).toEqual({
      label: "Light intensity, PAR",
      name: "par",
      observations: 2,
      median: 150,
    });
  });

  it("writes each category a row without a parameter on every refresh, beside the counted ones", async () => {
    const result = await client.query(
      "SELECT category, observations FROM metrics_parameter_stats WHERE parameter = '' ORDER BY category",
    );

    assertSuccess(result);
    expect(result.value.rows).toEqual([
      ["derived", 0],
      ["sensor", 0],
    ]);
  });

  it("reads the pool facts", async () => {
    const result = await adapter.getPoolFacts();

    assertSuccess(result);
    expect(result.value).toMatchObject({
      sessionMedianMeasurements: 2,
      currentStreakDays: 1,
      deviceEnduranceDays: 1,
      simultaneityPeakDevices: 1,
      timezonesAllTime: 2,
      timezonesPeakDay: 1,
    });
    expect(result.value?.meanArrivalGapSeconds).toBeCloseTo(
      (recent.getTime() - earlier.getTime()) / 1000,
      3,
    );
  });

  it("reads an experiment's days within the window", async () => {
    const result = await adapter.getScopedDailyActivity(60);

    assertSuccess(result);
    expect(result.value).toEqual([
      { date: dateOf(older), experimentId: "e2", measurements: 1 },
      { date: dateOf(earlier), experimentId: "e1", measurements: 1 },
      { date: dateOf(recent), experimentId: "e1", measurements: 1 },
    ]);
  });

  it("reads one kind of resource's days within the window", async () => {
    const protocols = await adapter.getResourceDailyActivity("protocol", 60);
    const macros = await adapter.getResourceDailyActivity("macro", 30);

    assertSuccess(protocols);
    assertSuccess(macros);
    expect(protocols.value).toEqual([
      { date: dateOf(earlier), resourceType: "protocol", resourceId: "p1", measurements: 1 },
      { date: dateOf(recent), resourceType: "protocol", resourceId: "p1", measurements: 1 },
    ]);
    expect(macros.value).toEqual([
      { date: dateOf(earlier), resourceType: "macro", resourceId: "mac1", measurements: 1 },
      { date: dateOf(recent), resourceType: "macro", resourceId: "mac1", measurements: 1 },
    ]);
  });

  it("reads the last 30 days' contributors and publishers per experiment", async () => {
    const contributors = await adapter.getContributorPairs();
    const devices = await adapter.getDevicePairs();

    assertSuccess(contributors);
    assertSuccess(devices);
    expect(contributors.value).toEqual(
      expect.arrayContaining([
        { experimentId: "e1", userId: "u1" },
        { experimentId: "e1", userId: "u2" },
      ]),
    );
    expect(contributors.value).toHaveLength(2);
    expect(devices.value).toEqual(
      expect.arrayContaining([
        { experimentId: "e1", clientId: "c1" },
        { experimentId: "e1", clientId: "c2" },
      ]),
    );
    expect(devices.value).toHaveLength(2);
  });
});

describe("StoreTables against the migrations", () => {
  // A sorted page picks its rows by the key, so it must be the table's whole sorting key; and the
  // client folds each month on its own, which holds only while a row's month is part of its key.
  it.each([
    ["measurements", MEASUREMENTS_TABLE],
    ["macro_results", MACRO_RESULTS_TABLE],
    ["uploads", UPLOADS_TABLE],
  ])(
    "%s is read by its migration's sorting key, which holds its partition's time",
    (name, table) => {
      const create =
        storeMigrationStatements().find((statement) =>
          statement.includes(`CREATE TABLE IF NOT EXISTS ${name}\n`),
        ) ?? "";

      expect(create).toContain(`ORDER BY (${["experiment_id", ...table.key].join(", ")})`);
      const partitionTime = /PARTITION BY toYYYYMM\((\w+)\)/.exec(create)?.[1];
      expect(table.key).toContain(partitionTime);
    },
  );

  it.each(["measurements_by_device", "device_events"])(
    "%s, which the device views fold, holds its partition's time in its sorting key",
    (name) => {
      const create =
        storeMigrationStatements().find((statement) =>
          statement.includes(`CREATE TABLE IF NOT EXISTS ${name}\n`),
        ) ?? "";

      const partitionTime = /PARTITION BY toYYYYMM\((\w+)\)/.exec(create)?.[1] ?? "";
      const sortingKey = /^ORDER BY \((.*)\)$/m.exec(create)?.[1].split(", ") ?? [];
      expect(partitionTime).not.toBe("");
      expect(sortingKey).toContain(partitionTime);
    },
  );

  it.each([
    ["measurements", MEASUREMENTS_TABLE],
    ["macro_results", MACRO_RESULTS_TABLE],
  ])(
    "%s gets its index on the processed time, which the release leaves unbuilt for older parts",
    (name, table) => {
      const statements = storeMigrationStatements();
      const added = `ALTER TABLE ${name} ADD INDEX IF NOT EXISTS processed_times processed_timestamp TYPE minmax GRANULARITY 1`;

      expect(table.columns.map(({ expression }) => expression)).toContain("processed_timestamp");
      expect(table.key).not.toContain("processed_timestamp");
      expect(statements.some((statement) => statement.endsWith(added))).toBe(true);
      // Building it waits behind any running mutation, such as a reload's delete.
      const isBuilt = statements.some((statement) =>
        statement.includes("MATERIALIZE INDEX processed_times"),
      );
      expect(isBuilt).toBe(false);
    },
  );

  it.each([
    ["macro_results", MACRO_RESULTS_TABLE],
    ["uploads", UPLOADS_TABLE],
  ])("%s holds the text each payload is shown from", (name, table) => {
    const texts = Object.values(table.payloadTexts ?? {});

    expect(texts).toHaveLength(1);
    for (const text of texts) {
      const added = `ALTER TABLE ${name} ADD COLUMN IF NOT EXISTS ${text} Nullable(String)`;
      expect(storeMigrationStatements().some((statement) => statement.includes(added))).toBe(true);
    }
  });
});

/** A reader of this spec's own, given the grants and row policy the module gives the store's. */
const POLICY_READER = "adapter_spec_reader";
const POLICY_READER_PASSWORD = "adapter-spec";
const READER_POLICY = "adapter_spec_reader_policy";

async function createReader(admin: ClickHouseClient): Promise<void> {
  await dropReader(admin);
  await admin.command({
    query: `CREATE USER ${POLICY_READER} IDENTIFIED BY '${POLICY_READER_PASSWORD}'`,
  });
  for (const name of [...STORE_READER_ACCESS.views, ...STORE_READER_ACCESS.tables]) {
    await admin.command({ query: `GRANT SELECT ON store.${name} TO ${POLICY_READER}` });
  }
  const tables = STORE_READER_ACCESS.tables.map((table) => `store.${table}`).join(", ");
  await admin.command({
    query: `CREATE ROW POLICY ${READER_POLICY} ON ${tables} USING ${STORE_READER_ACCESS.rowFilter} TO ${POLICY_READER}`,
  });
}

async function dropReader(admin: ClickHouseClient): Promise<void> {
  const tables = STORE_READER_ACCESS.tables.map((table) => `store.${table}`).join(", ");
  await admin.command({ query: `DROP ROW POLICY IF EXISTS ${READER_POLICY} ON ${tables}` });
  await admin.command({ query: `DROP USER IF EXISTS ${POLICY_READER}` });
}
