import { faker } from "@faker-js/faker";

import { experimentExports } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { ExperimentDataExportsRepository } from "../../../core/repositories/experiment-data-exports.repository";
import { ListExportsUseCase } from "./list-exports";

describe("ListExportsUseCase", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let useCase: ListExportsUseCase;
  let exportsRepository: ExperimentDataExportsRepository;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    useCase = testApp.module.get(ListExportsUseCase);
    exportsRepository = testApp.module.get(ExperimentDataExportsRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("lists the table's exports in the API's shape", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Exports", userId: testUserId });
    const recorded = await exportsRepository.createOrJoinInFlight({
      experimentId: experiment.id,
      tableName: "raw_data",
      format: "parquet",
      anonymizeContributors: false,
      createdBy: testUserId,
    });
    assertSuccess(recorded);
    await exportsRepository.complete(recorded.value.record.id, {
      exportId: recorded.value.record.id,
      format: "parquet",
      rowCount: 2_000_000,
      snapshotAt: new Date().toISOString(),
      parts: [
        { name: "part-00000.snappy.parquet", sizeBytes: 900 },
        { name: "part-00001.snappy.parquet", sizeBytes: 100 },
      ],
    });

    const result = await useCase.execute(experiment.id, testUserId, { tableName: "raw_data" });

    assertSuccess(result);
    expect(result.value.exports).toEqual([
      expect.objectContaining({
        exportId: recorded.value.record.id,
        status: "completed",
        rowCount: 2_000_000,
        totalBytes: 1000,
        partCount: 2,
        errorCode: null,
        anonymizeContributors: false,
      }),
    ]);
  });

  it("hides exports with contributor names from a reader before the list limit", async () => {
    const { experiment } = await testApp.createExperiment({
      name: "Anonymised",
      userId: testUserId,
      visibility: "public",
      anonymizeContributors: true,
    });
    const readerId = await testApp.createTestUser({});
    const anonymized = await exportsRepository.createOrJoinInFlight({
      experimentId: experiment.id,
      tableName: "raw_data",
      format: "csv",
      anonymizeContributors: true,
      createdBy: testUserId,
    });
    assertSuccess(anonymized);
    // More named exports than one page holds, all newer than the anonymized one.
    const formats = ["csv", "ndjson", "json-array", "parquet", "xlsx"] as const;
    await testApp.database.insert(experimentExports).values(
      Array.from({ length: 60 }, (_, i) => ({
        experimentId: experiment.id,
        tableName: "raw_data",
        format: formats[i % formats.length],
        anonymizeContributors: false,
        status: "completed" as const,
        createdBy: testUserId,
        createdAt: new Date(Date.now() + (i + 1) * 1000),
      })),
    );

    const asReader = await useCase.execute(experiment.id, readerId, { tableName: "raw_data" });
    const asManager = await useCase.execute(experiment.id, testUserId, { tableName: "raw_data" });

    assertSuccess(asReader);
    expect(asReader.value.exports.map((record) => record.exportId)).toEqual([
      anonymized.value.record.id,
    ]);
    assertSuccess(asManager);
    expect(asManager.value.exports.some((record) => !record.anonymizeContributors)).toBe(true);
  });

  it("shows a reader every export when the experiment does not anonymize", async () => {
    const { experiment } = await testApp.createExperiment({
      name: "Open",
      userId: testUserId,
      visibility: "public",
    });
    const readerId = await testApp.createTestUser({});
    await exportsRepository.createOrJoinInFlight({
      experimentId: experiment.id,
      tableName: "raw_data",
      format: "csv",
      anonymizeContributors: false,
      createdBy: testUserId,
    });

    const result = await useCase.execute(experiment.id, readerId, { tableName: "raw_data" });

    assertSuccess(result);
    expect(result.value.exports).toHaveLength(1);
  });

  it("returns an empty list for a table with no exports", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Empty", userId: testUserId });

    const result = await useCase.execute(experiment.id, testUserId, { tableName: "raw_data" });

    assertSuccess(result);
    expect(result.value.exports).toEqual([]);
  });

  it("returns not found when the experiment does not exist", async () => {
    const result = await useCase.execute(faker.string.uuid(), testUserId, {
      tableName: "raw_data",
    });

    assertFailure(result);
    expect(result.error.code).toBe("NOT_FOUND");
  });
});
