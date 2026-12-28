import { readFileSync } from "fs";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type { ExperimentDataResponse } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { storeTimedListsQuery } from "../../common/modules/serving-store/services/query-builder/timed-lists-query";
import { dataFixture } from "../../test/data-fixtures";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { PageBytes } from "../core/models/page-bytes.model";
import { READING_ORDER } from "../core/ports/experiment-table-reads.port";
import { timedListRead } from "../core/repositories/timed-list-query";

/** The macro table the chart parity fixture's rows land in. */
const MACRO = "m1";

/** The experiment the chart parity fixture's rows belong to unless a row names another. */
const CHART_EXPERIMENT = "charts";

const zParityRow = z.object({
  experiment: z.string().optional(),
  id: z.number(),
  timestamp: z.string(),
  device_name: z.string().nullable(),
  latitude: z.number().nullable(),
  output: z.string(),
});

const PARITY = z
  .object({
    schema: z.string(),
    rows: z.array(zParityRow),
    matchSchema: z.string(),
    matches: z.array(zParityRow),
    cases: z.object({
      groupedStats: z.object({
        aggregation: z.unknown(),
        ordering: z.object({ column: z.string(), direction: z.enum(["ASC", "DESC"]) }),
      }),
    }),
  })
  .parse(JSON.parse(readFileSync(dataFixture("chart-parity.json"), "utf-8")));

/** What Spark returned for the case, worked out in the data tests. */
const GROUPED_STATS = z
  .object({
    groupedStats: z.object({
      columns: z.array(z.string()),
      types: z.array(z.string()),
      rows: z.array(z.array(z.union([z.number(), z.string(), z.null()]))),
    }),
  })
  .parse(JSON.parse(readFileSync(dataFixture("chart-results.json"), "utf-8"))).groupedStats;

/** Each row of the fixture's own experiment with the value it plots, by id. */
const SERIES = PARITY.rows
  .filter((row) => row.experiment === undefined)
  .map((row) => ({
    id: row.id,
    v: z.object({ v: z.number().nullish() }).parse(JSON.parse(row.output)).v ?? null,
  }))
  .sort((a, b) => a.id - b.id);

/** A cell as the type it holds, numbers compared within what their rounding allows. */
function expectCell(cell: unknown, type: string, expected: number | string | null): void {
  const isNumber = ["BIGINT", "INT", "DOUBLE"].includes(type);
  if (cell === null || !isNumber || typeof expected !== "number") {
    expect(cell).toEqual(expected === null ? null : String(expected));
    return;
  }
  expect(Number(cell)).toBeCloseTo(expected, 9);
}

describe("A chart read from the serving store", () => {
  const testApp = TestHarness.App;
  let ada: string;
  let ben: string;
  let experimentId: string;

  /** The fixture's macro rows and their schemas, as the feed writes them, its own rows this experiment's. */
  async function seedChartParity() {
    const experimentOf = (name = CHART_EXPERIMENT) =>
      name === CHART_EXPERIMENT ? experimentId : name;
    const macroRow = (macroId: string) => (row: z.infer<typeof zParityRow>) => ({
      experiment_id: experimentOf(row.experiment),
      id: row.id,
      raw_id: row.id,
      timestamp: row.timestamp,
      device_name: row.device_name,
      latitude: row.latitude,
      macro_id: macroId,
      workbook_version_id: `wv${String(row.id % 2)}`,
      macro_output: z.record(z.string(), z.unknown()).parse(JSON.parse(row.output)),
      macro_output_text: row.output,
      questions_data: {},
      annotations: [],
      _commit_version: 1,
      _commit_timestamp: "2027-01-02 00:00:00",
    });
    const schemas = (macroId: string, schema: string, rows: z.infer<typeof zParityRow>[]) =>
      [...new Set(rows.map((row) => experimentOf(row.experiment)))].map((experiment) => ({
        experiment_id: experiment,
        table_type: "macro",
        identifier: macroId,
        payload: "macro_output",
        schema,
        _commit_version: 1,
      }));

    await testApp.store.insert({
      table: "macro_results",
      values: [...PARITY.rows.map(macroRow(MACRO)), ...PARITY.matches.map(macroRow("m2"))],
      format: "JSONEachRow",
    });
    await testApp.store.insert({
      table: "payload_schemas",
      values: [
        ...schemas(MACRO, PARITY.schema, PARITY.rows),
        ...schemas("m2", PARITY.matchSchema, PARITY.matches),
      ],
      format: "JSONEachRow",
    });
  }

  async function chartRows(userId: string, query: Record<string, string>) {
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentData, {
      id: experimentId,
    });
    const response: SuperTestResponse<ExperimentDataResponse> = await testApp
      .get(path)
      .query({ tableName: MACRO, ...query })
      .withAuth(userId)
      .expect(StatusCodes.OK);
    const [table] = response.body;
    return table.data?.rows ?? [];
  }

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    const analytics: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
    analytics.setFlag(FEATURE_FLAGS.STORE_EXPERIMENT_READS, true);

    ada = await testApp.createTestUser({ name: "Ada Lovelace" });
    ben = await testApp.createTestUser({ name: "Ben Okri" });
    const { experiment } = await testApp.createExperiment({ name: "Charts", userId: ada });
    experimentId = experiment.id;
    await testApp.addExperimentCollaborator(experimentId, ben);
    await seedChartParity();
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("extracts the same pairs as individual JSON lookups while counting only times", async () => {
    const rows = [
      { V: 4, T: 1 },
      { T: "2", V: "5.5" },
      { T: null, V: 6 },
      { V: 7 },
      { T: 3 },
      { T: 4, V: null },
      { T: 5, extra: 99, V: 8 },
      null,
    ];
    const parent = {
      sql: `SELECT '${JSON.stringify(rows)}' AS burst`,
      columns: [],
      distinct: false,
    };
    const plan = {
      lists: [{ name: "burst", time: "T", value: "V" }],
      context: [],
      includeRows: false,
    };
    const queryRows = async (query: string) => {
      const result = await testApp.store.query({ query, format: "JSONCompactEachRow" });
      return result.json<(number | string | null)[]>();
    };
    const previous = await queryRows(
      `SELECT 'burst', JSONExtract(item, 'T', 'Nullable(Float64)') AS t, JSONExtract(item, 'V', 'Nullable(Float64)') FROM (${parent.sql}) ARRAY JOIN JSONExtractArrayRaw(burst) AS item WHERE t IS NOT NULL ORDER BY t DESC`,
    );
    const points = await queryRows(storeTimedListsQuery(parent, { ...plan, limit: 10 }).sql);
    expect(points).toEqual(previous);
    expect(points).toHaveLength(5);
    expect(await queryRows(storeTimedListsQuery(parent, plan).sql)).toEqual([
      [String(points.length)],
    ]);
  });

  it.each([
    { name: "positional arrays", rows: [{ t: 100, v: 1 }, [110, 9]], total: 1, value: 1 },
    {
      name: "non-finite times",
      rows: [
        { t: "NaN", v: 1 },
        { t: "Infinity", v: 2 },
        { t: "-Infinity", v: 3 },
        { t: 100, v: null },
        { t: 99, v: 4 },
      ],
      total: 2,
      value: null,
    },
  ])("excludes $name from the newest point and count", async ({ rows, total, value }) => {
    const parent = {
      sql: `SELECT '${JSON.stringify(rows)}' AS burst`,
      columns: [],
      distinct: false,
    };
    const plan = timedListRead(["burst"], { columns: ["burst"], includeRows: false }, [
      { name: "burst", type_name: "ARRAY", type_text: "ARRAY<STRUCT<t: DOUBLE, v: DOUBLE>>" },
    ]);
    if (plan.isFailure()) throw plan.error;
    const run = async (limit?: number) => {
      const query = storeTimedListsQuery(parent, { ...plan.value, limit }).sql;
      const result = await testApp.store.query({ query, format: "JSONCompactEachRow" });
      return result.json();
    };
    expect.soft(await run(1)).toEqual([["burst", 100, value]]);
    expect(await run()).toEqual([[String(total)]]);
  });

  it.each([
    ["DATE", "toDate('2027-01-02')"],
    ["TIMESTAMP_NTZ", "toDateTime64('2027-01-02 00:00:00', 3, 'UTC')"],
  ])("places a %s parent at midnight UTC", async (type, x) => {
    const plan = timedListRead(
      ["burst"],
      { columns: ["burst"], includeRows: true },
      [
        { name: "burst", type_name: "ARRAY", type_text: "ARRAY<STRUCT<t: DOUBLE, v: DOUBLE>>" },
        { name: "x", type_name: type, type_text: type },
      ],
      2,
      { column: "x" },
    );
    if (plan.isFailure()) throw plan.error;
    const sql = `SELECT '[{"t":1798847999999,"v":1},{"t":1798848000001,"v":2}]' AS burst, tuple(${x}) AS ${READING_ORDER}`;
    const query = storeTimedListsQuery({ sql, columns: [], distinct: false }, plan.value).sql;
    const result = await testApp.store.query({ query, format: "JSONCompactEachRow" });
    expect(await result.json()).toEqual([
      ["burst", 1798848000001, 2],
      ["", null, null],
    ]);
  });

  async function seedTimedLists() {
    const macro = "timed-lists";
    await testApp.store.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: [
        {
          id: 100,
          timestamp: "2027-01-01 01:00:00",
          device_name: "keep",
          v: 42,
          burst: [
            { t: null, v: 9 },
            { t: 2, v: 20 },
            { t: 1, v: 10 },
          ],
          other: [{ t: 50, v: 5 }],
          repeated: [
            { t: 0, v: 30 },
            { t: 0, v: 20 },
          ],
        },
        {
          id: 9,
          timestamp: "2027-01-01 02:00:00",
          device_name: "keep",
          v: 43,
          repeated: [{ t: 0, v: 10 }],
          burst: [],
          other: [],
        },
        {
          id: 102,
          timestamp: "2027-01-01 03:00:00",
          device_name: "drop",
          v: 99,
          burst: [{ t: 999, v: 999 }],
          other: [],
        },
      ].map(({ id, timestamp, device_name, ...macro_output }) => ({
        experiment_id: experimentId,
        id,
        raw_id: id,
        timestamp,
        device_name,
        macro_id: macro,
        workbook_version_id: "wv-timed",
        macro_output,
        macro_output_text: JSON.stringify(macro_output),
        latitude: id === 100 ? "nan" : 10,
        questions_data: { plot: id === 9 ? "2" : "10" },
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2027-01-02 00:00:00",
      })),
    });
    await testApp.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        {
          experiment_id: experimentId,
          table_type: "macro",
          identifier: macro,
          payload: "questions_data",
          schema: "OBJECT<plot: STRING>",
          _commit_version: 1,
        },
        {
          experiment_id: experimentId,
          table_type: "macro",
          identifier: macro,
          payload: "macro_output",
          schema:
            "OBJECT<v: DOUBLE, burst: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>, other: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>, repeated: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>>",
          _commit_version: 1,
        },
      ],
    });
    return macro;
  }

  it("keeps a stable suffix for tied readings across and within parents", async () => {
    const macro = await seedTimedLists();
    // Row 100 arrives before row 9, and its two equal-time values are in descending order.
    // The cap keeps a stable suffix, with an explicit X taking priority over parent id.
    for (const [orderBy, limit, expected] of [
      [undefined, 1, [20]],
      [undefined, 2, [30, 20]],
      [undefined, 3, [10, 30, 20]],
      ["timestamp", 2, [20, 10]],
      ["device_name", 2, [30, 20]],
    ] as const) {
      const tied: SuperTestResponse<ExperimentDataResponse> = await testApp
        .post(`/api/v1/experiments/${experimentId}/data/query`)
        .withAuth(ben)
        .send({
          tableName: macro,
          filters: [{ column: "device_name", operator: "equals", value: "keep" }],
          columns: orderBy ? `${orderBy},repeated` : "repeated",
          timedLists: { columns: ["repeated"], includeRows: false },
          orderBy,
          limit,
        })
        .expect(200);
      const points = tied.body[0].data;
      expect(points?.totalRows).toBe(3);
      expect(points?.truncated).toBe(limit < 3);
      expect(points?.rows.map((row) => Number(row.__openjii_reading_value))).toEqual(expected);
      expect(Object.keys(points?.rows[0] ?? {})).toEqual([
        ...(orderBy ? [orderBy] : []),
        "__openjii_reading_series",
        "__openjii_reading_time",
        "__openjii_reading_value",
      ]);
    }
  });

  it("breaks ties on an unselected descending DOUBLE with NaN above finite values", async () => {
    const tableName = await seedTimedLists();
    const response: SuperTestResponse<ExperimentDataResponse> = await testApp
      .post(`/api/v1/experiments/${experimentId}/data/query`)
      .withAuth(ben)
      .send({
        tableName,
        columns: "repeated",
        orderBy: "latitude",
        orderDirection: "DESC",
        timedLists: { columns: ["repeated"], includeRows: false },
        limit: 1,
      })
      .expect(200);
    expect(response.body[0].data?.rows.map((row) => Number(row.__openjii_reading_value))).toEqual([
      10,
    ]);
  });

  it("shares the newest window with numeric Unix milliseconds per parent", async () => {
    const tableName = "numeric-x";
    await testApp.store.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: [1, 2].map((day) => {
        const timestamp = `2027-01-0${day} 00:00:00`;
        const t = Date.UTC(2027, 0, day);
        const macro_output = {
          day,
          epoch: t,
          decimal_ms: t,
          elapsed: day,
          mixed: day === 1 ? 10 : t,
          bounds: day === 1 ? 946684800000 : 253402300799999,
          outside: day === 1 ? 946684799999 : 253402300800000,
          trace: [{ t, v: day }],
          later: [{ t: 253402300800000 + day, v: day }],
        };
        return {
          experiment_id: experimentId,
          id: t,
          raw_id: day,
          timestamp,
          macro_id: tableName,
          workbook_version_id: "wv-timed",
          latitude: t,
          device_name: timestamp,
          longitude: day === 1 ? null : "nan",
          macro_output,
          macro_output_text: JSON.stringify(macro_output),
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: timestamp,
        };
      }),
    });
    await testApp.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        {
          experiment_id: experimentId,
          table_type: "macro",
          identifier: tableName,
          payload: "macro_output",
          schema:
            "OBJECT<day: INT, epoch: BIGINT, decimal_ms: DECIMAL(20,2), elapsed: INT, mixed: BIGINT, bounds: BIGINT, outside: BIGINT, trace: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>, later: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>>",
          _commit_version: 1,
        },
      ],
    });
    const read = async (orderBy?: string, list = "trace") => {
      const result: SuperTestResponse<ExperimentDataResponse> = await testApp
        .post(`/api/v1/experiments/${experimentId}/data/query`)
        .withAuth(ben)
        .send({
          tableName,
          columns: `day,device_name,${list}`,
          orderBy,
          limit: 2,
          timedLists: { columns: [list], includeRows: true },
        })
        .expect(200);
      const data = result.body[0].data;
      expect(data?.totalRows).toBe(4);
      return data?.rows.map((row) => [Number(row.day), row.__openjii_reading_series]);
    };
    const twin = await read("timestamp");
    expect(twin).toEqual([
      [2, ""],
      [2, "trace"],
    ]);
    for (const column of ["epoch", "latitude", "decimal_ms"]) {
      expect(await read(column), column).toEqual(twin);
    }
    expect(await read("longitude")).toEqual([
      [1, "trace"],
      [2, "trace"],
    ]);
    expect(await read("mixed")).toEqual([
      [2, "trace"],
      [1, ""],
    ]);
    expect(await read("bounds", "later")).toEqual([
      [1, "later"],
      [2, "later"],
    ]);
    expect(await read("outside", "later")).toEqual([
      [1, ""],
      [2, ""],
    ]);
    for (const column of ["elapsed", "device_name", undefined]) {
      expect(await read(column), column).toEqual([
        [1, ""],
        [2, ""],
      ]);
    }
  });

  it("restores numeric parent order after both cuts without moving readings", async () => {
    const tableName = "parent-order";
    const low = Date.UTC(2000, 0, 1);
    const high = Date.UTC(10000, 0, 1) - 1;
    const values = [null, "nan", "-inf", low - 1, low, low, high, high + 1, "inf"];
    const timestamp = "2027-01-02 00:00:00";
    await testApp.store.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: values.flatMap((latitude, index) => {
        const id = index + 1;
        const trace =
          id === 6 ? [low - 1, low, low, high].map((t, i) => ({ t, v: (i + 1) * 10 })) : [];
        const row = {
          experiment_id: experimentId,
          id,
          raw_id: id,
          timestamp,
          latitude,
          device_name: String(id),
          workbook_version_id: "wv-timed",
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: timestamp,
        };
        return [
          {
            ...row,
            macro_id: tableName,
            macro_output: { trace },
            macro_output_text: JSON.stringify({ trace }),
          },
          {
            ...row,
            macro_id: "matched",
            macro_output: { label: id },
            macro_output_text: JSON.stringify({ label: id }),
          },
        ];
      }),
    });
    await testApp.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        {
          experiment_id: experimentId,
          table_type: "macro",
          identifier: tableName,
          payload: "macro_output",
          schema: "OBJECT<trace: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>>",
          _commit_version: 1,
        },
        {
          experiment_id: experimentId,
          table_type: "macro",
          identifier: "matched",
          payload: "macro_output",
          schema: "OBJECT<label: INT>",
          _commit_version: 1,
        },
      ],
    });
    const read = async (
      limit: number,
      orderDirection = "ASC",
      { joined = false, omitX = false }: { joined?: boolean; omitX?: boolean } = {},
    ) => {
      const x = joined ? "second__latitude" : "latitude";
      const context = ["id", ...(omitX ? [] : [x]), ...(joined ? ["second__label"] : [])];
      const result: SuperTestResponse<ExperimentDataResponse> = await testApp
        .post(`/api/v1/experiments/${experimentId}/data/query`)
        .withAuth(ben)
        .send({
          tableName,
          columns: [...context, "trace"].join(","),
          orderBy: x,
          orderDirection,
          limit,
          timedLists: { columns: ["trace"], includeRows: true },
          join: joined
            ? {
                tableName: "matched",
                matchColumn: "device_name",
                primaryTimeColumn: "timestamp",
                secondaryTimeColumn: "timestamp",
                toleranceMinutes: 5,
              }
            : undefined,
        })
        .expect(200);
      const data = result.body[0].data;
      expect(data?.totalRows).toBe(13);
      const names = [
        ...context,
        "__openjii_reading_series",
        "__openjii_reading_time",
        "__openjii_reading_value",
      ];
      expect(data?.columns.map((column) => column.name)).toEqual(names);
      return data?.rows.map((row) => {
        expect(Object.keys(row)).toEqual(names);
        if (joined) expect(Number(row.second__label)).toBe(Number(row.id));
        return row.__openjii_reading_series === ""
          ? Number(row.id)
          : -Number(row.__openjii_reading_value);
      });
    };
    // Parent ids are positive, reading values negative. The two readings at low stay in list order.
    const all = [1, 2, -10, 3, 4, -20, -30, 5, -40, 6, 7, 8, 9];
    const cut = [3, -20, -30, 4, -40, 6, 7, 8, 9];
    expect.soft(await read(20)).toEqual(all);
    expect.soft(await read(20, "DESC")).toEqual([9, 8, -10, 7, 5, -20, -30, 6, -40, 4, 3, 2, 1]);
    expect.soft(await read(9)).toEqual(cut);
    expect.soft(await read(9, "DESC")).toEqual([9, -20, -30, 8, -40, 7, 6, 4, 3]);
    for (const limit of [9, 20]) {
      for (const direction of ["ASC", "DESC"]) {
        expect
          .soft(await read(limit, direction, { joined: true, omitX: true }))
          .toEqual(await read(limit, direction, { joined: true }));
      }
    }
    vi.spyOn(PageBytes, "fitting").mockImplementation((rows) => rows.slice(0, 9));
    expect(await read(20)).toEqual(cut);
    expect(await read(20, "ASC", { joined: true, omitX: true })).toEqual(cut);
  });

  it("keeps parents without an X where an ordinary read of the same rows puts them", async () => {
    const tableName = "missing-answers";
    const time = Date.UTC(2027, 0, 2);
    const timestamp = "2027-01-02 00:00:00";
    const numbers = [null, 5, time, null, -3, 1e15];
    const texts = [null, "10", "2", "", "abc", "1.5"];
    await testApp.store.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: numbers.map((height, index) => {
        const id = index + 1;
        const macro_output = { trace: id === 3 ? [{ t: time + 1, v: 10 }] : [] };
        return {
          experiment_id: experimentId,
          id,
          raw_id: id,
          timestamp,
          latitude: height,
          device_name: "d",
          macro_id: tableName,
          workbook_version_id: "wv-timed",
          macro_output,
          macro_output_text: JSON.stringify(macro_output),
          questions_data: { height, note: texts[index] },
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: timestamp,
        };
      }),
    });
    await testApp.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        ["macro_output", "OBJECT<trace: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>>"],
        ["questions_data", "OBJECT<height: DOUBLE, note: STRING>"],
      ].map(([payload, schema]) => ({
        experiment_id: experimentId,
        table_type: "macro",
        identifier: tableName,
        payload,
        schema,
        _commit_version: 1,
      })),
    });
    const read = async (orderBy: string, orderDirection: string, columns: string[], limit = 20) => {
      const timedLists = columns.includes("trace")
        ? { columns: ["trace"], includeRows: true }
        : undefined;
      const result: SuperTestResponse<ExperimentDataResponse> = await testApp
        .post(`/api/v1/experiments/${experimentId}/data/query`)
        .withAuth(ben)
        .send({ tableName, columns: columns.join(","), orderBy, orderDirection, limit, timedLists })
        .expect(200);
      return result.body[0].data?.rows.map((row) =>
        row.__openjii_reading_series === "trace" ? 0 : Number(row.id),
      );
    };
    // Zero is the reading. Parents 1 and 4 have no number, and no text or an empty one.
    const cases: [string, string, number[]][] = [
      ["height", "ASC", [5, 2, 3, 0, 6, 1, 4]],
      ["height", "DESC", [6, 3, 2, 0, 5, 1, 4]],
      ["latitude", "ASC", [1, 4, 5, 0, 2, 3, 6]],
      ["latitude", "DESC", [6, 3, 2, 0, 5, 1, 4]],
      ["note", "ASC", [0, 6, 3, 2, 5, 4, 1]],
      ["note", "DESC", [0, 2, 3, 6, 5, 4, 1]],
    ];
    for (const [x, direction, expected] of cases) {
      const parents = expected.filter((id) => id !== 0);
      expect.soft(await read(x, direction, ["id"]), `${x} ${direction}`).toEqual(parents);
      for (const columns of [
        ["id", x, "trace"],
        ["id", "trace"],
      ]) {
        const label = `${x} ${direction} ${columns.join()}`;
        expect.soft(await read(x, direction, columns), label).toEqual(expected);
      }
    }
    // One parent without a number is cut, and the one that stays keeps its place.
    expect.soft(await read("height", "ASC", ["id", "trace"], 6)).toEqual([5, 2, 0, 3, 6, 4]);
  });

  it("returns parents newest first for a descending timestamp without moving readings", async () => {
    const tableName = "descending-times";
    // Two pairs of parents share a minute, one from before 2000, and parent 3 holds the readings.
    const minutes = [
      "1999-12-31 23:59",
      "1999-12-31 23:59",
      "2027-01-02 00:01",
      "2027-01-02 00:01",
    ];
    const minute = (text: string) => Date.parse(`${text.replace(" ", "T")}:00Z`);
    const times = [...minutes, "2027-01-02 00:02"].map((text) => `${text}:00`);
    const readings = ["1999-12-31 23:59", "2027-01-02 00:01", "2027-01-02 00:02"].map(minute);
    await testApp.store.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: times.flatMap((timestamp, index) => {
        const id = index + 1;
        const trace = id === 3 ? readings.map((t, i) => ({ t, v: (i + 1) * 10 })) : [];
        const row = {
          experiment_id: experimentId,
          id,
          raw_id: id,
          timestamp,
          device_name: String(id),
          workbook_version_id: "wv-timed",
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: timestamp,
        };
        const result = (macro_id: string, macro_output: object) => ({
          ...row,
          macro_id,
          macro_output,
          macro_output_text: JSON.stringify(macro_output),
        });
        // The first parent has no match, so its joined timestamp is null.
        return [
          result(tableName, { trace }),
          ...(id === 1 ? [] : [result("matched-times", { label: id })]),
        ];
      }),
    });
    await testApp.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        [tableName, "OBJECT<trace: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>>"],
        ["matched-times", "OBJECT<label: INT>"],
      ].map(([identifier, schema]) => ({
        experiment_id: experimentId,
        table_type: "macro",
        identifier,
        payload: "macro_output",
        schema,
        _commit_version: 1,
      })),
    });
    const read = async (
      orderDirection: "ASC" | "DESC",
      limit: number,
      { joined = false, omitX = false } = {},
    ) => {
      const x = joined ? "second__timestamp" : "timestamp";
      const context = omitX ? ["id"] : ["id", x];
      const result: SuperTestResponse<ExperimentDataResponse> = await testApp
        .post(`/api/v1/experiments/${experimentId}/data/query`)
        .withAuth(ben)
        .send({
          tableName,
          columns: [...context, "trace"].join(","),
          orderBy: x,
          orderDirection,
          limit,
          timedLists: { columns: ["trace"], includeRows: true },
          join: joined
            ? {
                tableName: "matched-times",
                matchColumn: "device_name",
                primaryTimeColumn: "timestamp",
                secondaryTimeColumn: "timestamp",
                toleranceMinutes: 0,
              }
            : undefined,
        })
        .expect(200);
      const data = result.body[0].data;
      expect(data).toMatchObject({ totalRows: 8, truncated: limit < 8 });
      expect(data?.columns.map((column) => column.name)).toEqual([
        ...context,
        "__openjii_reading_series",
        "__openjii_reading_time",
        "__openjii_reading_value",
      ]);
      return data?.rows.map((row) =>
        row.__openjii_reading_series === "" ? Number(row.id) : -Number(row.__openjii_reading_value),
      );
    };
    // Parent ids are positive, reading values negative. Equal times keep the order of their ids.
    expect.soft(await read("ASC", 20)).toEqual([1, 2, -10, 3, 4, -20, 5, -30]);
    expect.soft(await read("DESC", 20)).toEqual([5, 3, -10, 4, 1, -20, 2, -30]);
    expect.soft(await read("ASC", 5)).toEqual([3, 4, -20, 5, -30]);
    expect.soft(await read("DESC", 5)).toEqual([5, 3, -20, 4, -30]);
    expect.soft(await read("DESC", 5, { omitX: true })).toEqual([5, 3, -20, 4, -30]);
    // A missing time sorts last going down, as in an ordinary read.
    expect.soft(await read("ASC", 20, { joined: true })).toEqual([1, 2, -10, 3, 4, -20, 5, -30]);
    expect.soft(await read("DESC", 20, { joined: true })).toEqual([5, 3, -10, 4, 2, -20, 1, -30]);
    vi.spyOn(PageBytes, "fitting").mockImplementation((rows) => rows.slice(0, 5));
    const clipped = await testApp
      .post(`/api/v1/experiments/${experimentId}/data/query`)
      .withAuth(ben)
      .send({
        tableName,
        columns: "id,timestamp,trace",
        orderBy: "timestamp",
        orderDirection: "DESC",
        timedLists: { columns: ["trace"], includeRows: true },
      })
      .expect(200);
    const rows = (clipped.body as ExperimentDataResponse)[0].data?.rows;
    expect(rows?.map((row) => (row.__openjii_reading_series === "" ? Number(row.id) : 0))).toEqual([
      5, 3, 0, 4, 0,
    ]);
  });

  it("keeps the newest shared window of parents and two lists over three days", async () => {
    const macro = "three-days";
    await testApp.store.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: [1, 2, 3].map((id) => {
        const timestamp = `2027-01-0${id} 00:00:00`;
        const t = Date.UTC(2027, 0, id);
        const macro_output = { phi2: id * 10, trace: [{ t, v: id }], other: [{ t, v: id + 3 }] };
        return {
          experiment_id: experimentId,
          id,
          raw_id: id,
          timestamp,
          macro_id: macro,
          workbook_version_id: "wv-timed",
          macro_output,
          macro_output_text: JSON.stringify(macro_output),
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: timestamp,
        };
      }),
    });
    await testApp.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        {
          experiment_id: experimentId,
          table_type: "macro",
          identifier: macro,
          payload: "macro_output",
          schema:
            "OBJECT<phi2: DOUBLE, trace: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>, other: ARRAY<OBJECT<t: DOUBLE, v: DOUBLE>>>",
          _commit_version: 1,
        },
      ],
    });
    const read = async (limit: number) => {
      const result: SuperTestResponse<ExperimentDataResponse> = await testApp
        .post(`/api/v1/experiments/${experimentId}/data/query`)
        .withAuth(ben)
        .send({
          tableName: macro,
          columns: "id,timestamp,trace,other",
          orderBy: "timestamp",
          timedLists: { columns: ["trace", "other"], includeRows: true },
          limit,
        })
        .expect(200);
      return result.body[0].data;
    };
    const full = await read(10);
    const capped = await read(4);
    expect(full?.rows).toHaveLength(9);
    expect(capped?.totalRows).toBe(full?.rows.length);
    expect(capped?.rows).toEqual(full?.rows.slice(-4));
    const noX: SuperTestResponse<ExperimentDataResponse> = await testApp
      .post(`/api/v1/experiments/${experimentId}/data/query`)
      .withAuth(ben)
      .send({
        tableName: macro,
        columns: "phi2,trace",
        timedLists: { columns: ["trace"], includeRows: true },
        limit: 5,
      })
      .expect(200);
    expect(
      noX.body[0].data?.rows.map((row) => [row.__openjii_reading_series, Number(row.phi2)]),
    ).toEqual([
      ["trace", 20],
      ["trace", 30],
      ["", 10],
      ["", 20],
      ["", 30],
    ]);
    vi.spyOn(PageBytes, "fitting").mockImplementation((rows) => rows.slice(0, 3));
    const clipped = await read(10);
    expect(clipped?.rows).toEqual(full?.rows.slice(-3));
    expect(clipped).toMatchObject({ totalRows: 9, truncated: true });
    expect(capped?.rows.map((row) => [row.id, row.__openjii_reading_series])).toEqual([
      ["2", "trace"],
      ["3", ""],
      ["3", "other"],
      ["3", "trace"],
    ]);
  });

  it("expands filtered lists before the cap and counts the remaining points", async () => {
    const macro = await seedTimedLists();
    const body = {
      tableName: macro,
      columns: "timestamp,v,burst,other",
      timedLists: { columns: ["burst", "other"], includeRows: true },
      filters: [{ column: "device_name", operator: "equals", value: "keep" }],
      orderBy: "timestamp",
      limit: 4,
    };
    const response: SuperTestResponse<ExperimentDataResponse> = await testApp
      .post(`/api/v1/experiments/${experimentId}/data/query`)
      .withAuth(ben)
      .send(body)
      .expect(200);
    const data = response.body[0].data;
    expect(data?.truncated).toBe(true);
    expect(data?.totalRows).toBe(5);
    expect(data?.rows).toHaveLength(4);
    expect(
      data?.rows.map((row) => [
        row.__openjii_reading_series,
        row.__openjii_reading_time === null ? null : Number(row.__openjii_reading_time),
        row.__openjii_reading_value === null ? null : Number(row.__openjii_reading_value),
      ]),
    ).toEqual([
      ["burst", 2, 20],
      ["other", 50, 5],
      ["", null, null],
      ["", null, null],
    ]);
    // The projected integer is text in the response. Both sorts must put 2 before 10
    // (or 9 before 100) and leave private sort keys out of the result.
    for (const orderBy of ["plot", "id"]) {
      const mixed: SuperTestResponse<ExperimentDataResponse> = await testApp
        .post(`/api/v1/experiments/${experimentId}/data/query`)
        .withAuth(ben)
        .send({ ...body, columns: `${orderBy},v,burst,burst,other`, orderBy, limit: 5 })
        .expect(200);
      expect(mixed.body[0].data?.totalRows).toBe(5);
      const first = mixed.body[0].data?.rows.find((row) => row.__openjii_reading_series === "");
      expect(first?.[orderBy]).toBe(orderBy === "plot" ? "2" : "9");
      expect(first).not.toHaveProperty("__openjii_reading_order");
    }
    const listOnly: SuperTestResponse<ExperimentDataResponse> = await testApp
      .get(`/api/v1/experiments/${experimentId}/data`)
      .withAuth(ben)
      .query({
        tableName: macro,
        columns: "burst,other",
        timedLists: JSON.stringify({ columns: ["burst", "other"], includeRows: false }),
        filters: JSON.stringify(body.filters),
        limit: 10,
      })
      .expect(200);
    expect(listOnly.body[0].data?.rows).toHaveLength(3);
    await testApp
      .post(`/api/v1/experiments/${experimentId}/data/query`)
      .withAuth(ben)
      .send({ ...body, timedLists: { columns: ["v"], includeRows: false } })
      .expect(400);
    const full: SuperTestResponse<ExperimentDataResponse> = await testApp
      .post(`/api/v1/experiments/${experimentId}/data/query`)
      .withAuth(ben)
      .send({ ...body, limit: 10 })
      .expect(200);
    await testApp.store.insert({
      table: "macro_results",
      format: "JSONEachRow",
      values: [
        {
          experiment_id: experimentId,
          id: 200,
          raw_id: 200,
          timestamp: "2027-01-01 00:30:00",
          device_name: "keep",
          macro_id: "m2",
          workbook_version_id: "wv-timed",
          macro_output: { w: 8 },
          macro_output_text: '{"w":8}',
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: "2027-01-02 00:00:00",
        },
      ],
    });
    const joined: SuperTestResponse<ExperimentDataResponse> = await testApp
      .post(`/api/v1/experiments/${experimentId}/data/query`)
      .withAuth(ben)
      .send({
        ...body,
        limit: 10,
        columns: "timestamp,v,burst,other,second__w",
        join: {
          tableName: "m2",
          matchColumn: "device_name",
          primaryTimeColumn: "timestamp",
          secondaryTimeColumn: "timestamp",
          toleranceMinutes: 120,
        },
      })
      .expect(200);
    expect(joined.body[0].data?.rows).toHaveLength(5);
    expect(joined.body[0].data?.rows.map((row) => Number(row.second__w))).toEqual([8, 8, 8, 8, 8]);
    expect(full.body[0].data?.truncated).toBe(false);
    expect(full.body[0].data?.rows.at(2)).toMatchObject({
      __openjii_reading_series: "other",
      __openjii_reading_time: "50.0",
      __openjii_reading_value: "5.0",
    });
  });

  it("aggregates a member's chart as Spark aggregates the same rows", async () => {
    const { aggregation, ordering } = PARITY.cases.groupedStats;

    const rows = await chartRows(ben, {
      aggregation: JSON.stringify(aggregation),
      orderBy: ordering.column,
      orderDirection: ordering.direction,
    });

    expect(rows).toHaveLength(GROUPED_STATS.rows.length);
    GROUPED_STATS.rows.forEach((expected, rowIndex) =>
      GROUPED_STATS.columns.forEach((column, index) =>
        expectCell(rows[rowIndex][column], GROUPED_STATS.types[index], expected[index]),
      ),
    );
  });

  it("plots a member's raw series as the rows hold it", async () => {
    const rows = await chartRows(ben, { columns: "id,v", orderBy: "id", orderDirection: "ASC" });

    expect(rows.map((row) => row.id)).toEqual(SERIES.map(({ id }) => String(id)));
    rows.forEach((row, index) => expectCell(row.v, "DOUBLE", SERIES[index].v));
  });

  it("plots a member's rows by the workbook version that produced them", async () => {
    const rows = await chartRows(ben, {
      columns: "id,workbook_version_id",
      orderBy: "id",
      orderDirection: "ASC",
    });

    expect(rows.map((row) => row.workbook_version_id)).toEqual(
      SERIES.map(({ id }) => `wv${String(id % 2)}`),
    );
  });

  // The warehouse's view adds a comment made on the web to the phone's annotations before MAX
  // ranks them; the store holds the phone's alone, so its answer would leave the comment out.
  it("refuses the greatest of a chart's annotations, which a comment added on the web is not in", async () => {
    const annotate = testApp.resolveOrpcPath(contract.experiments.addAnnotation, {
      id: experimentId,
    });
    await testApp
      .post(annotate)
      .withAuth(ben)
      .send({
        tableName: MACRO,
        rowId: "1",
        annotation: { type: "comment", content: { type: "comment", text: "wilted" } },
      })
      .expect(StatusCodes.CREATED);
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentData, {
      id: experimentId,
    });

    await testApp
      .get(path)
      .query({
        tableName: MACRO,
        aggregation: JSON.stringify({ functions: [{ column: "annotations", function: "max" }] }),
      })
      .withAuth(ben)
      .expect(StatusCodes.BAD_REQUEST);
  });

  // An output's own name comes before a path into the contributor, so the read sorts a number.
  it("sorts by an aggregate named contributor.name beside a running sum by device, as the aggregate", async () => {
    const rows = await chartRows(ben, {
      aggregation: JSON.stringify({
        groupBy: [{ column: "device" }, { column: "contributor" }],
        functions: [
          { column: "*", function: "cumsum" },
          { column: "latitude", function: "max", alias: "contributor.name" },
        ],
      }),
      orderBy: "contributor.name",
      orderDirection: "DESC",
    });

    expect(rows.map((row) => row["contributor.name"])).toEqual([
      "52.10005",
      "5.5",
      "3.0",
      "2.0",
      "1.0",
      null,
    ]);
  });

  it("sorts by an aggregate named device as the aggregate", async () => {
    const rows = await chartRows(ben, {
      aggregation: JSON.stringify({
        groupBy: [{ column: "device_name" }],
        functions: [{ column: "latitude", function: "max", alias: "device" }],
      }),
      orderBy: "device",
      orderDirection: "DESC",
    });

    expect(rows.map((row) => row.device)).toEqual(["52.10005", "5.5", "3.0", "2.0", "1.0", null]);
  });

  it("refuses someone who is not a member", async () => {
    const stranger = await testApp.createTestUser({ name: "Cleo Stranger" });
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentData, {
      id: experimentId,
    });

    await testApp
      .get(path)
      .query({ tableName: MACRO, columns: "id,v" })
      .withAuth(stranger)
      .expect(StatusCodes.FORBIDDEN);
  });
});
