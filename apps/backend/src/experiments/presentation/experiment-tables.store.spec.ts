import { readFileSync } from "fs";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  ExperimentTableColumnsResponse,
  ExperimentTablesMetadataList,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { success } from "../../common/utils/fp-utils";
import { dataFixture } from "../../test/data-fixtures";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import type { ExperimentTableMetadata } from "../core/models/experiment-data.model";
import { DATABRICKS_PORT } from "../core/ports/databricks.port";
import type { DatabricksPort } from "../core/ports/databricks.port";
import { SERVING_STORE_PORT } from "../core/ports/serving-store.port";
import type { ServingStorePort } from "../core/ports/serving-store.port";
import { ExperimentDataRepository } from "../core/repositories/experiment-data.repository";

/** The lines the feed writes for one experiment, table by table, which a data test pins. */
const FEED = z
  .record(z.string(), z.array(z.record(z.string(), z.unknown())))
  .parse(JSON.parse(readFileSync(dataFixture("serving_store_feed.json"), "utf-8")));

/** The measurements the feed writes for the fixture's experiment. */
const MEASUREMENTS = z
  .array(z.object({ processed_timestamp: z.string() }))
  .parse(FEED.measurements);

const zFeedAnnotations = z.array(z.record(z.string(), z.unknown()));

/** A store time, which is UTC, as the API writes it. */
function apiTime(storeTime: string): string {
  return new Date(`${storeTime.replace(" ", "T")}Z`).toISOString();
}

describe("The data page's tables, read afresh from the serving store", () => {
  const testApp = TestHarness.App;
  let ada: string;
  let ben: string;
  let experimentId: string;

  /** Inserts the feed's lines as this experiment's, each contributor as the user standing in for it. */
  async function seedFeed(experiment: string, contributors: Record<string, string>) {
    const contributor = (id: unknown) => (typeof id === "string" ? (contributors[id] ?? id) : id);

    for (const [table, lines] of Object.entries(FEED)) {
      await testApp.store.insert({
        table,
        values: lines.map((line) => ({
          ...line,
          experiment_id: experiment,
          ...("user_id" in line ? { user_id: contributor(line.user_id) } : {}),
          ...("annotations" in line
            ? {
                annotations: zFeedAnnotations.parse(line.annotations).map((annotation) => ({
                  ...annotation,
                  createdBy: contributor(annotation.createdBy),
                })),
              }
            : {}),
        })),
        format: "JSONEachRow",
        clickhouse_settings: { input_format_skip_unknown_fields: 0 },
      });
    }
  }

  async function rawData(userId: string) {
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentTables, {
      id: experimentId,
    });
    const response: SuperTestResponse<ExperimentTablesMetadataList> = await testApp
      .get(path)
      .withAuth(userId)
      .expect(StatusCodes.OK);
    return {
      source: response.headers["x-data-source"],
      table: response.body.find(({ identifier }) => identifier === "raw_data"),
    };
  }

  async function columns(userId: string, query: { tableName: string; join?: string }) {
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentTableColumns, {
      id: experimentId,
    });
    const response: SuperTestResponse<ExperimentTableColumnsResponse> = await testApp
      .get(path)
      .query(query)
      .withAuth(userId)
      .expect(StatusCodes.OK);
    return response.body;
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
    const { experiment } = await testApp.createExperiment({ name: "Plots", userId: ada });
    experimentId = experiment.id;
    await testApp.addExperimentCollaborator(experimentId, ben);
    await seedFeed(experimentId, { u1: ada, u2: ben });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("counts a row the moment the feed writes it, with no cache between", async () => {
    const newest = MEASUREMENTS.map(({ processed_timestamp }) => processed_timestamp)
      .sort()
      .at(-1);

    const before = await rawData(ben);
    await testApp.store.insert({
      table: "measurements",
      values: [
        {
          experiment_id: experimentId,
          id: 99,
          timestamp: "2026-10-19 13:00:00",
          processed_timestamp: "2026-10-19 13:00:03",
          user_id: ada,
          questions_data: {},
          annotations: [],
          _commit_version: 2,
          _commit_timestamp: "2026-10-19 13:00:04",
        },
      ],
      format: "JSONEachRow",
    });
    const after = await rawData(ben);

    expect(before.source).toBe("store");
    expect(before.table).toMatchObject({
      totalRows: MEASUREMENTS.length,
      latestRowAt: newest === undefined ? null : apiTime(newest),
    });
    expect(after.table).toMatchObject({
      totalRows: MEASUREMENTS.length + 1,
      latestRowAt: apiTime("2026-10-19 13:00:03"),
    });
  });

  it("answers a column read with the schema revision the listing gives its table", async () => {
    const { table } = await rawData(ben);
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentTableColumns, {
      id: experimentId,
    });

    const response: SuperTestResponse<ExperimentTableColumnsResponse> = await testApp
      .get(path)
      .query({ tableName: "raw_data" })
      .withAuth(ben)
      .expect(StatusCodes.OK);

    expect(table?.schemaRevision).toEqual(expect.any(String));
    expect(response.body.schemaRevisions).toEqual({ raw_data: table?.schemaRevision });
    expect(response.body.columns.map(({ name }) => name)).toContain("workbook_version_id");
  });

  it("stamps a column read with the revision its columns were built from while the listing moves", async () => {
    const before = await rawData(ben);
    const repository = testApp.module.get(ExperimentDataRepository);
    const columnsRead = vi.spyOn(repository, "getTableColumns");
    // A new field lands and the listing is read afresh after the request begins, before its shape.
    columnsRead.mockImplementationOnce(async (params) => {
      await testApp.store.insert({
        table: "payload_schemas",
        values: [
          {
            experiment_id: experimentId,
            table_type: "static",
            identifier: "raw_data",
            payload: "questions_data",
            schema: "OBJECT<height: STRING, new_field: STRING, plot: STRING>",
            _commit_version: 2,
          },
        ],
        format: "JSONEachRow",
      });
      await repository.listTablesAfresh(experimentId, "store");
      columnsRead.mockRestore();
      return repository.getTableColumns(params);
    });

    const answer = await columns(ben, { tableName: "raw_data" });
    const after = await rawData(ben);

    expect(after.table?.schemaRevision).not.toEqual(before.table?.schemaRevision);
    expect(answer.columns.map(({ name }) => name)).toContain("new_field");
    expect(answer.schemaRevisions).toEqual({ raw_data: after.table?.schemaRevision });
  });

  it("stamps no revision on joined columns the warehouse built for a table the store lacks", async () => {
    const warehouse: DatabricksPort = testApp.module.get(DATABRICKS_PORT);
    const store: ServingStorePort = testApp.module.get(SERVING_STORE_PORT);
    const listed = (
      identifier: string,
      tableType: "static" | "upload",
    ): ExperimentTableMetadata => ({
      identifier,
      tableType,
      displayName: null,
      rowCount: 2,
      latestRowAt: null,
      schemaRevision: `warehouse-${identifier}`,
    });
    const column = (name: string, type: string) => ({
      name,
      type_name: type,
      type_text: type,
      position: 0,
    });
    vi.spyOn(warehouse, "getExperimentTableMetadata").mockResolvedValue(
      success([listed("raw_data", "static"), listed("weather", "upload")]),
    );
    vi.spyOn(warehouse, "getExperimentTableColumns").mockResolvedValue(
      success(["id", "timestamp", "station"]),
    );
    vi.spyOn(warehouse, "buildExperimentQuery").mockImplementation(({ tableName }) =>
      success(`columns ${tableName}`),
    );
    const warehouseReads = vi.spyOn(warehouse, "executeSqlQuery").mockResolvedValue(
      success({
        columns: [
          column("id", "STRING"),
          column("timestamp", "TIMESTAMP"),
          column("station", "STRING"),
        ],
        rows: [],
        totalRows: 0,
        truncated: false,
      }),
    );
    const storeReads = vi.spyOn(store, "executeQuery");
    const join = JSON.stringify({
      tableName: "weather",
      matchColumn: "station",
      primaryTimeColumn: "timestamp",
      secondaryTimeColumn: "timestamp",
      toleranceMinutes: 5,
    });

    const answer = await columns(ben, { tableName: "raw_data", join });

    expect(answer.columns.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["id", "station"]),
    );
    expect(answer.schemaRevisions).toBeUndefined();
    expect(warehouseReads).toHaveBeenCalledTimes(2);
    expect(storeReads).not.toHaveBeenCalled();
  });

  it("refuses the listing to someone who is not a member", async () => {
    const stranger = await testApp.createTestUser({ name: "Cleo Stranger" });
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentTables, {
      id: experimentId,
    });

    await testApp.get(path).withAuth(stranger).expect(StatusCodes.FORBIDDEN);
  });
});
