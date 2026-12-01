import { createCache } from "cache-manager";
import { readFileSync } from "fs";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  ExperimentDataResponse,
  ExperimentDistinctValuesResponse,
  ExperimentTableColumnsResponse,
  ExperimentTableVersion,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { CacheAdapter } from "../../common/modules/cache/cache.adapter";
import { assertSuccess } from "../../common/utils/fp-utils";
import { dataFixture } from "../../test/data-fixtures";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { AnnotationMergerService } from "../application/services/annotation-merger.service";
import { ContributorAnonymizerService } from "../application/services/contributor-anonymizer.service";
import { ExperimentDataSourceService } from "../application/services/experiment-data-source.service";
import { ExperimentStoreReadsService } from "../application/services/experiment-store-reads.service";
import { ExperimentTableChangesService } from "../application/services/experiment-table-changes.service";
import { DATABRICKS_PORT } from "../core/ports/databricks.port";
import type { DatabricksPort } from "../core/ports/databricks.port";
import { SERVING_STORE_PORT } from "../core/ports/serving-store.port";
import type { ServingStorePort } from "../core/ports/serving-store.port";
import { ExperimentDataRepository } from "../core/repositories/experiment-data.repository";

/** The lines the feed writes for one experiment, table by table, which a data test pins. */
const FEED = z
  .record(z.string(), z.array(z.record(z.string(), z.unknown())))
  .parse(JSON.parse(readFileSync(dataFixture("serving_store_feed.json"), "utf-8")));

const zFeedAnnotations = z.array(z.record(z.string(), z.unknown()));

const MACRO = "6f1c2b9e-0d4a-4e8b-9c3f-2a7d5e1b8c40";
const UPLOAD = "soil-samples";

describe("Table reads after a change another backend task announced", () => {
  // The task a page's reload reaches, which listed the experiment's tables before the change.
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

  /** A measurement the feed writes after the page loaded, answering a question the feed had not seen. */
  async function measureVariety() {
    await testApp.store.insert({
      table: "measurements",
      values: [
        {
          experiment_id: experimentId,
          id: 99,
          timestamp: "2026-10-19 13:00:00",
          processed_timestamp: "2026-10-19 13:00:03",
          user_id: ada,
          questions_data: { height: "14", plot: "B2", variety: "Nipponbare" },
          annotations: [],
          _commit_version: 2,
          _commit_timestamp: "2026-10-19 13:00:04",
        },
      ],
      format: "JSONEachRow",
    });
    await testApp.store.insert({
      table: "payload_schemas",
      values: [
        {
          experiment_id: experimentId,
          table_type: "static",
          identifier: "raw_data",
          payload: "questions_data",
          schema: "OBJECT<height: STRING, plot: STRING, variety: STRING>",
          _commit_version: 2,
        },
      ],
      format: "JSONEachRow",
    });
  }

  /** A macro's first result and a first upload, which make two tables the page loaded without. */
  async function addMacroAndUpload() {
    await testApp.store.insert({
      table: "macro_results",
      values: [
        {
          experiment_id: experimentId,
          id: 11,
          raw_id: 1,
          timestamp: "2026-10-19 13:00:00.123456",
          processed_timestamp: "2026-10-19 13:00:05.654321",
          user_id: ada,
          macro_id: MACRO,
          macro_output: { phi2: 0.71 },
          macro_output_text: '{"phi2":0.71}',
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: "2026-10-19 13:00:06",
        },
      ],
      format: "JSONEachRow",
    });
    await testApp.store.insert({
      table: "uploads",
      values: [
        {
          experiment_id: experimentId,
          id: 5,
          upload_table_id: UPLOAD,
          upload_table_name: "Soil samples",
          created_by: ada,
          uploaded_at: "2026-10-19 13:01:00.5",
          uploaded_data: { plot: "A1", ph: 6.5 },
          uploaded_data_text: '{"plot":"A1","ph":6.5}',
          _commit_version: 1,
          _commit_timestamp: "2026-10-19 13:01:01",
        },
      ],
      format: "JSONEachRow",
    });
  }

  /** Another backend task over the same store, with caches of its own, as each task has. */
  function otherTask(): ExperimentTableChangesService {
    const cache = createCache();
    const repository = new ExperimentDataRepository(
      testApp.module.get<DatabricksPort>(DATABRICKS_PORT),
      new CacheAdapter(cache, { prefix: "experiment:", ttlMs: 15_000, staleMs: 600_000 }),
      new CacheAdapter(cache, { prefix: "experiment-schema:", ttlMs: 3_600_000 }),
      testApp.module.get(ContributorAnonymizerService),
      testApp.module.get(AnnotationMergerService),
      testApp.module.get(ExperimentDataSourceService),
      testApp.module.get(ExperimentStoreReadsService),
    );
    return new ExperimentTableChangesService(
      repository,
      testApp.module.get<ServingStorePort>(SERVING_STORE_PORT),
    );
  }

  /** The tables' versions the other task's change stream announces as it opens. */
  async function announced(): Promise<ExperimentTableVersion[]> {
    const stream = otherTask().open(experimentId, ben, () => Promise.resolve(true));
    assertSuccess(stream);
    const first = await stream.value.next();
    await stream.value.return(undefined);
    if (first.value?.type !== "changed") {
      throw new Error("The change stream opened without the tables");
    }
    return first.value.tables;
  }

  /** The version of a table, raw data unless named, as the page sends what its listing holds. */
  function versionsOf(tables: ExperimentTableVersion[], tableName = "raw_data"): string {
    return JSON.stringify(
      tables
        .filter(({ identifier }) => identifier === tableName)
        .map(({ identifier, totalRows, latestRowAt, schemaRevision, contentRevision }) => ({
          identifier,
          totalRows,
          latestRowAt,
          schemaRevision,
          contentRevision,
        })),
    );
  }

  async function read(query: Record<string, string>) {
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentData, {
      id: experimentId,
    });
    const response: SuperTestResponse<ExperimentDataResponse> = await testApp
      .get(path)
      .query({ tableName: "raw_data", ...query })
      .withAuth(ben)
      .expect(StatusCodes.OK);
    const [table] = response.body;
    return table;
  }

  async function columnNames(query: Record<string, string> = {}) {
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentTableColumns, {
      id: experimentId,
    });
    const response: SuperTestResponse<ExperimentTableColumnsResponse> = await testApp
      .get(path)
      .query({ tableName: "raw_data", ...query })
      .withAuth(ben)
      .expect(StatusCodes.OK);
    return response.body.columns.map(({ name }) => name);
  }

  async function distinctValues(query: Record<string, string>) {
    const path = testApp.resolveOrpcPath(contract.experiments.getDistinctColumnValues, {
      id: experimentId,
    });
    const response: SuperTestResponse<ExperimentDistinctValuesResponse> = await testApp
      .get(path)
      .query({ tableName: "raw_data", ...query })
      .withAuth(ben)
      .expect(StatusCodes.OK);
    return response.body.values;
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

  it("pages the table with the row count the change announced, and the pages it makes", async () => {
    const before = await read({ page: "1", pageSize: "3" });
    await measureVariety();
    const tables = await announced();

    const unversioned = await read({ page: "1", pageSize: "3" });
    const versioned = await read({ page: "1", pageSize: "3", versions: versionsOf(tables) });

    expect(tables.find(({ identifier }) => identifier === "raw_data")?.totalRows).toBe(4);
    expect(before).toMatchObject({ totalRows: 3, totalPages: 1 });
    // A read naming no version is served from this task's own copy, as before.
    expect(unversioned).toMatchObject({ totalRows: 3, totalPages: 1 });
    expect(versioned).toMatchObject({ totalRows: 4, totalPages: 2 });
    // The answer says which version it came from, and only to a read that named one.
    expect(versioned.versions).toEqual(JSON.parse(versionsOf(tables)));
    expect(unversioned.versions).toBeUndefined();
  });

  it("returns the columns of a schema the change announced, and plots them", async () => {
    const before = await columnNames();
    await measureVariety();
    const versions = versionsOf(await announced());

    const after = await columnNames({ versions });
    const page = await read({ page: "1", pageSize: "3", versions });
    const chart = await read({ columns: "id,variety", versions });

    expect(before).not.toContain("variety");
    expect(after).toContain("variety");
    expect(page.data?.columns.map(({ name }) => name)).toContain("variety");
    expect(chart.data?.rows.find((row) => row.id === "99")).toMatchObject({
      variety: "Nipponbare",
    });
  });

  it("pages a macro table and an upload table this task has not listed, at the versions announced", async () => {
    await read({ page: "1", pageSize: "3" });
    await addMacroAndUpload();
    const tables = await announced();

    const macro = await read({
      tableName: MACRO,
      page: "1",
      pageSize: "3",
      versions: versionsOf(tables, MACRO),
    });
    const upload = await read({
      tableName: UPLOAD,
      page: "1",
      pageSize: "3",
      versions: versionsOf(tables, UPLOAD),
    });

    expect(tables.map(({ identifier }) => identifier)).toEqual(
      expect.arrayContaining([MACRO, UPLOAD]),
    );
    expect(macro).toMatchObject({ totalRows: 1, totalPages: 1 });
    expect(upload).toMatchObject({ totalRows: 1, totalPages: 1 });
  });

  it("pages tables that appear after a read named a table the experiment lacks", async () => {
    await read({ page: "1", pageSize: "3" });
    const missing = JSON.stringify([
      { identifier: "no-such-table", totalRows: 1, latestRowAt: null, schemaRevision: null },
    ]);
    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentData, {
      id: experimentId,
    });
    await testApp
      .get(path)
      .query({ tableName: "raw_data", versions: missing })
      .withAuth(ben)
      .expect(StatusCodes.BAD_REQUEST);
    await testApp
      .get(path)
      .query({ tableName: "no-such-table", page: "1", pageSize: "3", versions: missing })
      .withAuth(ben)
      .expect(StatusCodes.NOT_FOUND);
    await addMacroAndUpload();
    const tables = await announced();

    const macro = await read({
      tableName: MACRO,
      page: "1",
      pageSize: "3",
      versions: versionsOf(tables, MACRO),
    });
    const upload = await read({
      tableName: UPLOAD,
      page: "1",
      pageSize: "3",
      versions: versionsOf(tables, UPLOAD),
    });

    expect(macro).toMatchObject({ totalRows: 1, totalPages: 1 });
    expect(upload).toMatchObject({ totalRows: 1, totalPages: 1 });
  });

  it("lists the values of a column the change's schema added, for a filter on it", async () => {
    await read({ page: "1", pageSize: "3" });
    await measureVariety();
    const versions = versionsOf(await announced());

    const values = await distinctValues({ column: "variety", versions });

    expect(values).toEqual(["Nipponbare"]);
  });
});
