import { StatusCodes } from "http-status-codes";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  ExperimentAggregationItem,
  ExperimentDataAggregation,
  ExperimentDataFilter,
  ExperimentDataResponse,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { success } from "../../common/utils/fp-utils";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { DATABRICKS_PORT } from "../core/ports/databricks.port";
import type { DatabricksPort } from "../core/ports/databricks.port";

/** The macro table the many-series chart reads. */
const MACRO = "m10";

/** The ten series the chart plots, named as a MultispeQ protocol's outputs are. */
const SERIES = [
  "phi2",
  "phi_npq",
  "phi_no",
  "linear_electron_flow",
  "npqt",
  "relative_chlorophyll",
  "leaf_temperature_differential",
  "ambient_humidity",
  "light_intensity_par",
  "leaf_thickness",
];

const MACRO_SCHEMA = `OBJECT<${SERIES.map((name) => `${name}: DOUBLE`).join(", ")}>`;

const FROM = "2026-09-07T00:00:00.000Z";
const TO = "2026-09-07T12:00:00.000Z";

/** Readings every half hour on three devices, one of them outside the chart's device filter. */
const READINGS = Array.from({ length: 36 }, (_, index) => ({
  id: index + 1,
  timestamp: new Date(Date.parse(FROM) - 3_600_000 + index * 1_800_000).toISOString(),
  device: ["MultispeQ-A", "MultispeQ-B", "MultispeQ-C"][index % 3],
  output: Object.fromEntries(SERIES.map((name, series) => [name, index + series / 10])),
}));

const FILTERS: ExperimentDataFilter[] = [
  { column: "device_name", operator: "in", value: ["MultispeQ-A", "MultispeQ-B"] },
  { column: "timestamp", operator: "between", value: [FROM, TO] },
];

/** The zoomed chart's read: the lowest and highest value of each series per width bucket. */
const AGGREGATION: ExperimentDataAggregation = {
  groupBy: [
    {
      column: "timestamp",
      widthBucket: { origin: Date.parse(FROM), width: 7_200_000, scale: "time" },
    },
  ],
  functions: [
    { column: "timestamp", function: "min", alias: "x_from" },
    { column: "timestamp", function: "max", alias: "x_to" },
    ...SERIES.flatMap((column, index): ExperimentAggregationItem[] => [
      { column, function: "min", alias: `y${index}_low` },
      { column, function: "max", alias: `y${index}_high` },
    ]),
    { column: "*", function: "count", alias: "rows" },
  ],
};

/** The read as the GET carries it, its structured fields JSON-encoded. */
const GET_QUERY = {
  tableName: MACRO,
  filters: JSON.stringify(FILTERS),
  aggregation: JSON.stringify(AGGREGATION),
};

/** The same read as the POST carries it. */
const POST_BODY = { tableName: MACRO, filters: FILTERS, aggregation: AGGREGATION };

/** The readings the filters keep. */
const KEPT = READINGS.filter(
  ({ timestamp, device }) => device !== "MultispeQ-C" && timestamp >= FROM && timestamp <= TO,
);

describe("A read by POST", () => {
  const testApp = TestHarness.App;
  let ada: string;
  let ben: string;
  let experimentId: string;
  let analytics: MockAnalyticsAdapter;

  const getPath = () =>
    testApp.resolveOrpcPath(contract.experiments.getExperimentData, { id: experimentId });
  const postPath = () =>
    testApp.resolveOrpcPath(contract.experiments.queryExperimentData, { id: experimentId });

  /** The readings as the feed writes them to the store, with their schema. */
  async function seedReadings() {
    await testApp.store.insert({
      table: "macro_results",
      values: READINGS.map((reading) => ({
        experiment_id: experimentId,
        id: reading.id,
        raw_id: reading.id,
        timestamp: reading.timestamp.replace("T", " ").replace("Z", ""),
        device_name: reading.device,
        latitude: null,
        macro_id: MACRO,
        macro_output: reading.output,
        macro_output_text: JSON.stringify(reading.output),
        questions_data: {},
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2027-01-02 00:00:00",
      })),
      format: "JSONEachRow",
    });
    await testApp.store.insert({
      table: "payload_schemas",
      values: [
        {
          experiment_id: experimentId,
          table_type: "macro",
          identifier: MACRO,
          payload: "macro_output",
          schema: MACRO_SCHEMA,
          _commit_version: 1,
        },
      ],
      format: "JSONEachRow",
    });
  }

  /** The warehouse's view of the table, answering every statement with one bucket. */
  function warehouseHoldsTheTable() {
    const databricks: DatabricksPort = testApp.module.get(DATABRICKS_PORT);
    vi.spyOn(databricks, "getExperimentTableMetadata").mockResolvedValue(
      success([
        {
          identifier: MACRO,
          tableType: "macro",
          displayName: null,
          rowCount: READINGS.length,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: MACRO_SCHEMA,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ]),
    );
    vi.spyOn(databricks, "getExperimentTableColumns").mockResolvedValue(
      success([
        { name: "id", type: "BIGINT" },
        { name: "timestamp", type: "TIMESTAMP" },
        { name: "device_name", type: "STRING" },
        { name: "macro_id", type: "STRING" },
        { name: "macro_output", type: "VARIANT" },
        { name: "questions_data", type: "VARIANT" },
      ]),
    );
    const aliases = [
      "timestamp_bucket",
      "x_from",
      "x_to",
      ...SERIES.flatMap((_, index) => [`y${index}_low`, `y${index}_high`]),
      "rows",
    ];
    return vi.spyOn(databricks, "executeSqlQuery").mockResolvedValue(
      success({
        columns: aliases.map((name, position) => ({
          name,
          type_name: "DOUBLE",
          type_text: "DOUBLE",
          position,
        })),
        rows: [aliases.map((_, index) => String(index))],
        totalRows: 1,
        truncated: false,
      }),
    );
  }

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    analytics = testApp.module.get(AnalyticsAdapter);
    analytics.setFlag(FEATURE_FLAGS.STORE_EXPERIMENT_READS, true);

    ada = await testApp.createTestUser({ name: "Ada Lovelace" });
    ben = await testApp.createTestUser({ name: "Ben Okri" });
    const { experiment } = await testApp.createExperiment({ name: "Leaves", userId: ada });
    experimentId = experiment.id;
    await testApp.addExperimentCollaborator(experimentId, ben);
    await seedReadings();
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("carries a read whose query string is past the 2,048 bytes a proxy in front of the API accepts", () => {
    expect(new URLSearchParams(GET_QUERY).toString().length).toBeGreaterThan(2048);
  });

  it("answers the many-series chart from the store as the GET answers it", async () => {
    const byGet = await testApp
      .get(getPath())
      .query(GET_QUERY)
      .withAuth(ben)
      .expect(StatusCodes.OK);

    const byPost: SuperTestResponse<ExperimentDataResponse> = await testApp
      .post(postPath())
      .withAuth(ben)
      .send(POST_BODY)
      .expect(StatusCodes.OK);

    expect(byPost.body).toEqual(byGet.body);
    const rows = byPost.body[0].data?.rows ?? [];
    expect(rows.reduce((sum, row) => sum + Number(row.rows), 0)).toBe(KEPT.length);
    const highest = Math.max(...rows.map((row) => Number(row.y9_high)));
    expect(highest).toBeCloseTo(Math.max(...KEPT.map(({ output }) => output.leaf_thickness)), 9);
  });

  it("answers it from the warehouse as the GET does, with the same statements", async () => {
    analytics.setFlag(FEATURE_FLAGS.STORE_EXPERIMENT_READS, false);
    const statements = warehouseHoldsTheTable();

    const byGet = await testApp
      .get(getPath())
      .query(GET_QUERY)
      .withAuth(ben)
      .expect(StatusCodes.OK);
    const getStatements = statements.mock.calls.map(([, sql, parameters]) => [sql, parameters]);
    statements.mockClear();
    const byPost = await testApp
      .post(postPath())
      .withAuth(ben)
      .send(POST_BODY)
      .expect(StatusCodes.OK);
    const postStatements = statements.mock.calls.map(([, sql, parameters]) => [sql, parameters]);

    expect(byPost.body).toEqual(byGet.body);
    expect(getStatements.length).toBeGreaterThan(0);
    expect(postStatements).toEqual(getStatements);
  });

  it("refuses someone who is not a member, as the GET does", async () => {
    const stranger = await testApp.createTestUser({ name: "Cleo Stranger" });

    await testApp.get(getPath()).query(GET_QUERY).withAuth(stranger).expect(StatusCodes.FORBIDDEN);
    await testApp.post(postPath()).withAuth(stranger).send(POST_BODY).expect(StatusCodes.FORBIDDEN);
  });

  it("refuses a request without a session, as the GET does", async () => {
    await testApp.get(getPath()).query(GET_QUERY).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    await testApp.post(postPath()).withoutAuth().send(POST_BODY).expect(StatusCodes.UNAUTHORIZED);
  });

  it("serves a member's API key as the GET does", async () => {
    const key = await testApp.createApiKey(ben);

    const byGet = await testApp
      .get(getPath())
      .query(GET_QUERY)
      .withApiKey(ben, key)
      .expect(StatusCodes.OK);
    const byPost = await testApp
      .post(postPath())
      .withApiKey(ben, key)
      .send(POST_BODY)
      .expect(StatusCodes.OK);

    expect(byPost.body).toEqual(byGet.body);
  });

  it.each([
    { name: "a read without a table", read: { filters: FILTERS } },
    { name: "a page size past 1,000", read: { tableName: MACRO, pageSize: 1001 } },
    {
      name: "a between filter with one bound",
      read: {
        tableName: MACRO,
        filters: [{ column: "timestamp", operator: "between", value: [FROM] }],
      },
    },
    {
      name: "an aggregate ordered by a column it takes none of",
      read: {
        tableName: MACRO,
        aggregation: { functions: [{ column: "phi2", function: "min", orderColumn: "id" }] },
      },
    },
    {
      name: "more than 50 aggregates",
      read: {
        tableName: MACRO,
        aggregation: {
          functions: Array.from({ length: 51 }, (_, index) => ({
            column: "phi2",
            function: "max",
            alias: `a${index}`,
          })),
        },
      },
    },
    {
      name: "an in list of more than 1,000 values",
      read: {
        tableName: MACRO,
        filters: [
          { column: "phi2", operator: "in", value: Array.from({ length: 1001 }, (_, i) => i) },
        ],
      },
    },
    {
      name: "more than 100 filters",
      read: {
        tableName: MACRO,
        filters: Array.from({ length: 101 }, () => ({
          column: "phi2",
          operator: "greater_than",
          value: 0,
        })),
      },
    },
  ])("rejects $name, as the GET does", async ({ read }) => {
    const query = Object.fromEntries(
      Object.entries(read).map(([field, value]) => [
        field,
        typeof value === "object" ? JSON.stringify(value) : String(value),
      ]),
    );

    await testApp.get(getPath()).query(query).withAuth(ben).expect(StatusCodes.BAD_REQUEST);
    await testApp.post(postPath()).withAuth(ben).send(read).expect(StatusCodes.BAD_REQUEST);
  });

  it.each([
    {
      name: "filters JSON-encoded as the GET sends them",
      body: { ...POST_BODY, filters: GET_QUERY.filters },
    },
    { name: "a page number as text", body: { tableName: MACRO, page: "1" } },
  ])("takes its fields as JSON values, refusing $name", async ({ body }) => {
    await testApp.post(postPath()).withAuth(ben).send(body).expect(StatusCodes.BAD_REQUEST);
  });
});
