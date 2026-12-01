import { faker } from "@faker-js/faker";
import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { Logger } from "@nestjs/common";
import type { Cache } from "cache-manager";
import { expect } from "vitest";

import {
  DATA_QUERY_MAX_LIMIT,
  WellKnownColumnTypes,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentTableHeldVersion } from "@repo/api/domains/experiment/data/experiment-data.schema";

import type { AggregationSpec } from "../../../common/modules/databricks/services/query-builder/query-builder.types";
import { ErrorCodes } from "../../../common/utils/error-codes";
import {
  AppError,
  success,
  failure,
  assertSuccess,
  assertFailure,
} from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { AnnotationMergerService } from "../../application/services/annotation-merger.service";
import { ContributorAnonymizerService } from "../../application/services/contributor-anonymizer.service";
import { ExperimentDataSourceService } from "../../application/services/experiment-data-source.service";
import { ExperimentStoreReadsService } from "../../application/services/experiment-store-reads.service";
import type { AnnotationRecord } from "../models/experiment-data-annotation.model";
import { PAGE_BYTE_LIMIT, PAGE_TOO_LARGE_MESSAGE } from "../models/experiment-data.model";
import type {
  ExperimentDataSource,
  ExperimentTableMetadata,
} from "../models/experiment-data.model";
import type { ExperimentDto } from "../models/experiment.model";
import { CACHE_PORT, SCHEMA_CACHE_PORT } from "../ports/cache.port";
import type { CachePort } from "../ports/cache.port";
import { DATABRICKS_PORT } from "../ports/databricks.port";
import type { DatabricksPort } from "../ports/databricks.port";
import { SERVING_STORE_PORT, STORE_QUERY_TOO_LARGE } from "../ports/serving-store.port";
import type { ServingStorePort } from "../ports/serving-store.port";
import { ExperimentAnnotationsRepository } from "./experiment-annotations.repository";
import { ExperimentDataRepository } from "./experiment-data.repository";

/* eslint-disable @typescript-eslint/unbound-method */

type ExperimentQuery = Parameters<DatabricksPort["buildExperimentQuery"]>[0];

const WAREHOUSE: ExperimentDataSource = "warehouse";

describe("ExperimentDataRepository", () => {
  const testApp = TestHarness.App;
  let repository: ExperimentDataRepository;
  let databricksPort: DatabricksPort;

  const VIEW_COLUMNS = ["id", "timestamp", "device"];

  const mockExperiment: ExperimentDto = {
    id: faker.string.uuid(),
    name: "Test Experiment",
    description: "Test description",
    status: "active",
    visibility: "private",
    embargoUntil: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: faker.string.uuid(),
  } as ExperimentDto;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    repository = testApp.module.get(ExperimentDataRepository);
    databricksPort = testApp.module.get(DATABRICKS_PORT);
    // Table metadata is cached per experiment; the fixtures reuse it.
    await testApp.module.get<Cache>(CACHE_MANAGER).clear();
    vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(success(VIEW_COLUMNS));
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it.each(["static", "macro"] as const)(
    "keeps %s client ids available for labels but hidden from user columns",
    async (tableType) => {
      const experimentId = faker.string.uuid();
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([
          {
            identifier: "raw_data",
            tableType,
            displayName: null,
            rowCount: 1,
            latestRowAt: null,
            schemaRevision: "client-id",
            macroSchema: tableType === "macro" ? "OBJECT<client_id: STRING>" : null,
            questionsSchema: tableType === "static" ? "OBJECT<client_id: STRING>" : null,
          },
        ]),
      );
      vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(
        success([...VIEW_COLUMNS, "client_id"]),
      );
      const build = vi
        .spyOn(databricksPort, "buildExperimentQuery")
        .mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [{ name: "client_id", type_name: "STRING", type_text: "STRING", position: 0 }],
          rows: [["user-defined"]],
          totalRows: 1,
          truncated: false,
        }),
      );
      const result = await repository.getTableColumns({
        experimentId,
        tableName: "raw_data",
        source: WAREHOUSE,
      });
      assertSuccess(result);
      expect(build).toHaveBeenCalledWith(
        expect.objectContaining({
          baseColumns: [...VIEW_COLUMNS, "client_id"],
          reservedColumns: VIEW_COLUMNS,
        }),
      );
      expect(build.mock.calls[0]?.[0].exceptColumns).toContain("client_id");
      expect(result.value.columns[0]).not.toHaveProperty("renamedFrom");
    },
  );

  describe("getTableData", () => {
    const experimentId = faker.string.uuid();

    const baseParams = {
      experimentId,
      experiment: mockExperiment,
      tableName: "raw_data",
      source: WAREHOUSE,
    };

    it("should successfully get table data with pagination", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      const mockQuery = `SELECT * FROM ${databricksPort.CENTRUM_SCHEMA_NAME}.${databricksPort.RAW_DATA_TABLE_NAME} LIMIT 5 OFFSET 0`;
      const mockSchemaData = {
        columns: [
          { name: "id", type_name: "string", type_text: "string", position: 0 },
          { name: "value", type_name: "number", type_text: "int", position: 1 },
        ],
        rows: [
          ["1", "100"],
          ["2", "200"],
        ],
        totalRows: 2,
        truncated: false,
      };

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success(mockQuery));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(mockSchemaData));

      const result = await repository.getTableData({
        ...baseParams,
        page: 1,
        pageSize: 5,
      });

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toHaveLength(1);
      expect(result.value[0]).toMatchObject({
        name: "raw_data",
        catalog_name: "Test Experiment",
        schema_name: databricksPort.CENTRUM_SCHEMA_NAME,
        page: 1,
        pageSize: 5,
        totalRows: 100,
        totalPages: 20,
      });
      expect(result.value[0].data?.rows).toEqual([
        { id: "1", value: "100" },
        { id: "2", value: "200" },
      ]);

      expect(databricksPort.getExperimentTableMetadata).toHaveBeenCalledWith(experimentId, {
        includeSchemas: true,
      });
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith({
        baseColumns: VIEW_COLUMNS,
        tableName: "raw_data",
        tableType: "static",
        experimentId,
        columns: undefined,
        variants: undefined,
        exceptColumns: ["experiment_id", "questions_data", "custom_metadata"],
        ordering: undefined,
        limit: 5,
        offset: 0,
      });
    });

    it("logs one read summary with the warehouse phases split out", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];
      const countData = {
        columns: [{ name: "total", type_name: "long", type_text: "BIGINT", position: 0 }],
        rows: [["7"]],
        totalRows: 1,
        truncated: false,
      };
      const pageData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"], ["2"]],
        totalRows: 2,
        truncated: false,
      };

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(
        success("SELECT id FROM raw_data"),
      );
      vi.spyOn(databricksPort, "executeSqlQuery").mockImplementation((_schema, sql) =>
        Promise.resolve(success(sql.startsWith("SELECT COUNT") ? countData : pageData)),
      );
      const logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

      const result = await repository.getTableData({
        ...baseParams,
        columns: ["id"],
        filters: [{ column: "id", operator: "equals", value: "1" }],
        page: 2,
        pageSize: 2,
      });

      assertSuccess(result);
      expect(result.value[0]).toMatchObject({ page: 2, pageSize: 2, totalRows: 7, totalPages: 4 });
      expect(logSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: "Experiment data read",
          experimentId,
          tableName: "raw_data",
          mode: "filtered-page",
          metadataMs: expect.any(Number) as number,
          countMs: expect.any(Number) as number,
          dataMs: expect.any(Number) as number,
          totalMs: expect.any(Number) as number,
          rows: 2,
          totalRows: 2,
          truncated: false,
        }),
      );
      // The Postgres lookup of later annotations is a phase of its own.
      expect(JSON.stringify(logSpy.mock.calls)).toMatch(/"annotationsMs":\d+/);
      logSpy.mockRestore();
    });

    it("issues the filtered COUNT and the page as concurrent statements", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];
      const countData = {
        columns: [{ name: "total", type_name: "long", type_text: "BIGINT", position: 0 }],
        rows: [["12"]],
        totalRows: 1,
        truncated: false,
      };
      const pageData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"], ["2"], ["3"]],
        totalRows: 3,
        truncated: false,
      };
      const settle: (() => void)[] = [];

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(
        success("SELECT id FROM raw_data"),
      );
      const executeSpy = vi.spyOn(databricksPort, "executeSqlQuery").mockImplementation(
        (_schema, sql) =>
          new Promise((resolve) => {
            settle.push(() =>
              resolve(success(sql.startsWith("SELECT COUNT") ? countData : pageData)),
            );
          }),
      );
      executeSpy.mockClear();

      const pending = repository.getTableData({
        ...baseParams,
        columns: ["id"],
        filters: [{ column: "id", operator: "equals", value: "1" }],
        page: 3,
        pageSize: 3,
      });

      // Both statements are in flight before either one has answered.
      await vi.waitFor(() => expect(executeSpy).toHaveBeenCalledTimes(2));
      settle.forEach((resolve) => resolve());

      const result = await pending;
      assertSuccess(result);
      expect(result.value[0]).toMatchObject({ page: 3, pageSize: 3, totalRows: 12, totalPages: 4 });
      expect(result.value[0].data?.rows).toEqual([{ id: "1" }, { id: "2" }, { id: "3" }]);
    });

    it("runs an identical read once while it is in flight, and again once it finished", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];
      const rows = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"]],
        totalRows: 1,
        truncated: false,
      };
      const settle: (() => void)[] = [];

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(
        success("SELECT id FROM raw_data"),
      );
      const executeSpy = vi.spyOn(databricksPort, "executeSqlQuery").mockImplementation(
        () =>
          new Promise((resolve) => {
            settle.push(() => resolve(success(rows)));
          }),
      );
      executeSpy.mockClear();

      const chartRead = { ...baseParams, columns: ["id"] };
      const first = repository.getTableData(chartRead);
      const second = repository.getTableData(chartRead);

      await vi.waitFor(() => expect(settle).toHaveLength(1));
      settle.forEach((resolve) => resolve());

      const [firstResult, secondResult] = await Promise.all([first, second]);
      assertSuccess(firstResult);
      assertSuccess(secondResult);
      expect(secondResult.value[0].data?.rows).toEqual([{ id: "1" }]);
      expect(executeSpy).toHaveBeenCalledTimes(1);

      const third = repository.getTableData(chartRead);
      await vi.waitFor(() => expect(settle).toHaveLength(2));
      settle.slice(1).forEach((resolve) => resolve());
      assertSuccess(await third);
      expect(executeSpy).toHaveBeenCalledTimes(2);
    });

    it("serves the table metadata from the cache on the next read", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];
      const pageData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"]],
        totalRows: 1,
        truncated: false,
      };
      const metadataSpy = vi
        .spyOn(databricksPort, "getExperimentTableMetadata")
        .mockResolvedValue(success(mockMetadata));
      metadataSpy.mockClear();
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(pageData));

      const first = await repository.getTableData({ ...baseParams, page: 1, pageSize: 5 });
      const second = await repository.getTableData({ ...baseParams, page: 2, pageSize: 5 });

      assertSuccess(first);
      assertSuccess(second);
      expect(second.value[0]).toMatchObject({ page: 2, totalRows: 100 });
      expect(metadataSpy).toHaveBeenCalledTimes(1);
    });

    it("reads a table from the snapshot the tables listing served", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: "2026-09-22T10:05:00.000Z",
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
        {
          identifier: "macro_123",
          tableType: "macro",
          displayName: null,
          rowCount: 7,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];
      const pageData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"]],
        totalRows: 1,
        truncated: false,
      };
      const metadataSpy = vi
        .spyOn(databricksPort, "getExperimentTableMetadata")
        .mockResolvedValue(success(mockMetadata));
      metadataSpy.mockClear();
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(pageData));

      const listing = await repository.tablesMetadata(experimentId, WAREHOUSE);
      const page = await repository.getTableData({ ...baseParams, page: 1, pageSize: 5 });

      assertSuccess(listing);
      assertSuccess(page);
      expect(listing.value).toEqual(mockMetadata);
      expect(page.value[0]).toMatchObject({ totalRows: 100, totalPages: 20 });
      expect(metadataSpy).toHaveBeenCalledTimes(1);
    });

    it("does not cache a failed metadata lookup", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];
      const pageData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"]],
        totalRows: 1,
        truncated: false,
      };
      const metadataSpy = vi
        .spyOn(databricksPort, "getExperimentTableMetadata")
        .mockResolvedValueOnce(failure(AppError.internal("warehouse unavailable")))
        .mockResolvedValueOnce(success(mockMetadata));
      metadataSpy.mockClear();
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(pageData));

      const first = await repository.getTableData({ ...baseParams, page: 1, pageSize: 5 });
      const second = await repository.getTableData({ ...baseParams, page: 1, pageSize: 5 });

      assertFailure(first);
      expect(first.error.message).toContain("warehouse unavailable");
      assertSuccess(second);
      expect(metadataSpy).toHaveBeenCalledTimes(2);
    });

    it("tags contributor id filters with the pseudonym salt when anonymizing", async () => {
      const pseudo = new ContributorAnonymizerService().pseudonymFor(mockExperiment.id, "u1");

      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 10,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [
            {
              name: "contributor",
              type_name: "STRUCT",
              type_text: WellKnownColumnTypes.CONTRIBUTOR,
              position: 0,
            },
          ],
          rows: [],
          totalRows: 0,
          truncated: false,
        }),
      );

      const result = await repository.getTableData({
        ...baseParams,
        experiment: { ...mockExperiment, anonymizeContributors: true },
        filters: [
          { column: "contributor.id", operator: "in", value: [pseudo] },
          { column: "site", operator: "equals", value: "field-a" },
        ],
        limit: 50,
      });

      assertSuccess(result);

      // The table's column types, then the read: the pseudonym is recomputed in SQL, not reversed.
      expect(databricksPort.executeSqlQuery).toHaveBeenCalledTimes(2);
      // The contributor filter carries the salt; the plain column filter does not.
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: [
            {
              column: "contributor.id",
              operator: "in",
              value: [pseudo],
              contributorPseudonymSalt: mockExperiment.id,
            },
            { column: "site", operator: "equals", value: "field-a" },
          ],
        }),
      );
    });

    it("leaves filters untouched when the experiment does not anonymize", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 10,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({ columns: [], rows: [], totalRows: 0, truncated: false }),
      );

      await repository.getTableData({
        ...baseParams,
        experiment: { ...mockExperiment, anonymizeContributors: false },
        filters: [{ column: "contributor.id", operator: "in", value: ["u1"] }],
        limit: 50,
      });

      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: [{ column: "contributor.id", operator: "in", value: ["u1"] }],
        }),
      );
    });

    describe("sorting by contributor", () => {
      const rawData: ExperimentTableMetadata = {
        identifier: "raw_data",
        displayName: "Raw data",
        tableType: "static",
        rowCount: 10,
        latestRowAt: null,
        schemaRevision: null,
        macroSchema: null,
        questionsSchema: null,
        customMetadataSchema: null,
      };

      beforeEach(() => {
        vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
          success([rawData]),
        );
        vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
        vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
          success({
            columns: [
              {
                name: "contributor",
                type_name: "STRUCT",
                type_text: WellKnownColumnTypes.CONTRIBUTOR,
                position: 0,
              },
              {
                name: "plot",
                type_name: "STRUCT",
                type_text: "STRUCT<id: STRING, name: STRING>",
                position: 1,
              },
            ],
            rows: [],
            totalRows: 0,
            truncated: false,
          }),
        );
      });

      it("orders an anonymized experiment by the pseudonym it shows, not the real name", async () => {
        await repository.getTableData({
          ...baseParams,
          experiment: { ...mockExperiment, anonymizeContributors: true },
          orderBy: "contributor.name",
          orderDirection: "DESC",
          page: 1,
          pageSize: 5,
        });

        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            ordering: {
              column: "contributor.id",
              direction: "DESC",
              rowId: "id",
              mode: { kind: "pseudonym", salt: mockExperiment.id },
            },
          }),
        );
      });

      it("orders by the name when the experiment does not anonymize", async () => {
        await repository.getTableData({
          ...baseParams,
          experiment: { ...mockExperiment, anonymizeContributors: false },
          orderBy: "contributor.name",
          page: 1,
          pageSize: 5,
        });

        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            ordering: { column: "contributor.name", direction: "ASC", rowId: "id" },
          }),
        );
      });

      it("keeps another struct's name order in an anonymized experiment", async () => {
        await repository.getTableData({
          ...baseParams,
          experiment: { ...mockExperiment, anonymizeContributors: true },
          orderBy: "plot.name",
          page: 1,
          pageSize: 5,
        });

        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            ordering: { column: "plot.name", direction: "ASC", rowId: "id" },
          }),
        );
      });

      it("orders an anonymized aggregation by the pseudonym too", async () => {
        const aggregation: AggregationSpec = {
          groupBy: [{ column: "contributor" }],
          functions: [{ column: "value", function: "avg" }],
        };

        await repository.getTableData({
          ...baseParams,
          experiment: { ...mockExperiment, anonymizeContributors: true },
          aggregation,
          orderBy: "contributor.name",
        });

        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            aggregation,
            ordering: {
              column: "contributor.id",
              direction: "ASC",
              rowId: "id",
              mode: { kind: "pseudonym", salt: mockExperiment.id },
            },
          }),
        );
      });
    });

    describe("an anonymized experiment's contributors", () => {
      const rawData: ExperimentTableMetadata = {
        identifier: "raw_data",
        displayName: "Raw data",
        tableType: "static",
        rowCount: 10,
        latestRowAt: null,
        schemaRevision: null,
        macroSchema: null,
        questionsSchema: null,
        customMetadataSchema: null,
      };
      const anonymized = { ...mockExperiment, anonymizeContributors: true };

      beforeEach(() => {
        vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
          success([rawData]),
        );
        vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
        vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
          success({
            columns: [
              {
                name: "contributor",
                type_name: "STRUCT",
                type_text: WellKnownColumnTypes.CONTRIBUTOR,
                position: 0,
              },
              {
                name: "plot",
                type_name: "STRUCT",
                type_text: "STRUCT<id: STRING, name: STRING>",
                position: 1,
              },
            ],
            rows: [],
            totalRows: 0,
            truncated: false,
          }),
        );
      });

      it.each([
        ["selecting a contributor's name", { columns: ["contributor.name"] }],
        [
          "filtering by a contributor's name",
          { filters: [{ column: "contributor.name", operator: "contains", value: "Ali" }] },
        ],
        [
          "filtering by the contributor column itself",
          { filters: [{ column: "contributor", operator: "equals", value: "u1" }] },
        ],
        [
          "grouping by a contributor's id",
          { aggregation: { groupBy: [{ column: "contributor.id", alias: "who" }] } },
        ],
        [
          "counting a contributor's names",
          {
            aggregation: {
              functions: [{ column: "contributor.name", function: "count_distinct" }],
            },
          },
        ],
        [
          "sorting by a contributor's avatar",
          { orderBy: "contributor.avatar", page: 1, pageSize: 5 },
        ],
        ["selecting a contributor's name in another case", { columns: ["Contributor.name"] }],
        [
          "filtering by the contributor column in another case",
          { filters: [{ column: "CONTRIBUTOR", operator: "equals", value: "u1" }] },
        ],
        [
          "sorting by a contributor's avatar in another case",
          { orderBy: "CONTRIBUTOR.avatar", page: 1, pageSize: 5 },
        ],
      ] satisfies [string, Partial<Parameters<ExperimentDataRepository["getTableData"]>[0]>][])(
        "refuses %s",
        async (_case, request) => {
          const result = await repository.getTableData({
            ...baseParams,
            experiment: anonymized,
            ...request,
          });

          assertFailure(result);
          expect(result.error.statusCode).toBe(400);
          // Only the lookup of the table's column types ran.
          expect(databricksPort.executeSqlQuery).toHaveBeenCalledTimes(1);
        },
      );

      it("refuses the distinct values of a contributor's name", async () => {
        const result = await repository.getDistinctColumnValues({
          source: WAREHOUSE,
          experimentId: baseParams.experimentId,
          experiment: anonymized,
          tableName: "raw_data",
          column: "contributor.name",
          limit: 10,
        });

        assertFailure(result);
        expect(result.error.statusCode).toBe(400);
        expect(databricksPort.executeSqlQuery).toHaveBeenCalledTimes(1);
      });

      it("sorts by the contributor column itself in the order of its pseudonyms", async () => {
        await repository.getTableData({
          ...baseParams,
          experiment: anonymized,
          orderBy: "contributor",
          page: 1,
          pageSize: 5,
        });

        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            ordering: {
              column: "contributor.id",
              direction: "ASC",
              rowId: "id",
              mode: { kind: "pseudonym", salt: mockExperiment.id },
            },
          }),
        );
      });

      it("sorts a contributor's name in another case by the pseudonym, under the column's own name", async () => {
        await repository.getTableData({
          ...baseParams,
          experiment: anonymized,
          orderBy: "Contributor.name",
          orderDirection: "DESC",
          page: 1,
          pageSize: 5,
        });

        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            ordering: {
              column: "contributor.id",
              direction: "DESC",
              rowId: "id",
              mode: { kind: "pseudonym", salt: mockExperiment.id },
            },
          }),
        );
      });

      it("reads another struct's fields as they are", async () => {
        const result = await repository.getTableData({
          ...baseParams,
          experiment: anonymized,
          columns: ["plot.name"],
          filters: [{ column: "plot.id", operator: "equals", value: "p1" }],
          page: 1,
          pageSize: 5,
        });

        assertSuccess(result);
        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            columns: ["plot.name"],
            filters: [{ column: "plot.id", operator: "equals", value: "p1" }],
          }),
        );
      });

      it("leaves a contributor's fields readable when the experiment does not anonymize", async () => {
        const result = await repository.getTableData({
          ...baseParams,
          experiment: { ...mockExperiment, anonymizeContributors: false },
          columns: ["contributor.name"],
          filters: [{ column: "contributor.name", operator: "contains", value: "Ali" }],
          page: 1,
          pageSize: 5,
        });

        assertSuccess(result);
        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({
            columns: ["contributor.name"],
            filters: [{ column: "contributor.name", operator: "contains", value: "Ali" }],
          }),
        );
      });
    });

    it("should return failure when table not found", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([]));

      const result = await repository.getTableData({
        ...baseParams,
        tableName: "nonexistent_table",
      });

      expect(result.isSuccess()).toBe(false);
      if (result.isFailure()) {
        expect(result.error.message).toContain("Table 'nonexistent_table' not found");
        expect(result.error.statusCode).toBe(404);
      }
    });

    it("should return failure when getExperimentTableMetadata fails", async () => {
      const error = AppError.internal("Databricks error");
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(failure(error));

      const result = await repository.getTableData(baseParams);

      expect(result.isSuccess()).toBe(false);
      if (result.isFailure()) {
        expect(result.error).toBe(error);
      }
    });

    it("should get full table data when specific columns are requested", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: "STRUCT<q1: STRING, q2: INT>",
          customMetadataSchema: null,
        },
      ];

      const mockQuery = `SELECT id, value FROM ${databricksPort.CENTRUM_SCHEMA_NAME}.${databricksPort.RAW_DATA_TABLE_NAME}`;
      const mockSchemaData = {
        columns: [
          { name: "id", type_name: "string", type_text: "string", position: 0 },
          { name: "value", type_name: "number", type_text: "int", position: 1 },
        ],
        rows: [
          ["1", "100"],
          ["2", "200"],
          ["3", "300"],
        ],
        totalRows: 3,
        truncated: false,
      };

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success(mockQuery));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(mockSchemaData));

      const result = await repository.getTableData({
        ...baseParams,
        columns: ["id", "value"],
      });

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toHaveLength(1);
      expect(result.value[0]).toMatchObject({
        name: "raw_data",
        catalog_name: "Test Experiment",
        schema_name: process.env.DATABRICKS_CENTRUM_SCHEMA_NAME ?? "default",
        page: 1,
        pageSize: 3,
        totalRows: 3,
        totalPages: 1,
      });

      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith({
        baseColumns: VIEW_COLUMNS,
        tableName: "raw_data",
        tableType: "static",
        experimentId,
        columns: ["id", "value"],
        variants: [
          { columnName: "questions_data", schema: "STRUCT<q1: STRING, q2: INT>", suffix: "answer" },
        ],
        reservedColumns: VIEW_COLUMNS,
        exceptColumns: ["experiment_id", "custom_metadata"],
        ordering: undefined,
        limit: DATA_QUERY_MAX_LIMIT + 1,
        offset: undefined,
        isChartRead: true,
      });
    });

    describe("one-page reads stop at a ceiling", () => {
      const metadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];
      const columns = [{ name: "id", type_name: "string", type_text: "string", position: 0 }];

      function answer(rows: string[][], total: number) {
        return vi
          .spyOn(databricksPort, "executeSqlQuery")
          .mockImplementation((_schema, sql) =>
            Promise.resolve(
              success(
                sql.startsWith("SELECT COUNT")
                  ? { columns, rows: [[String(total)]], totalRows: 1, truncated: false }
                  : { columns, rows, totalRows: rows.length, truncated: false },
              ),
            ),
          );
      }

      beforeEach(() => {
        vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
        vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(
          success("SELECT id FROM raw_data"),
        );
      });

      it("returns the rows up to the ceiling, flags the rest and counts every match", async () => {
        const executeSpy = answer([["1"], ["2"], ["3"]], 7);

        const result = await repository.getTableData({ ...baseParams, columns: ["id"], limit: 2 });

        assertSuccess(result);
        expect(result.value[0]).toMatchObject({ pageSize: 2, totalRows: 7, totalPages: 1 });
        expect(result.value[0].data).toMatchObject({
          rows: [{ id: "1" }, { id: "2" }],
          totalRows: 7,
          truncated: true,
        });
        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({ columns: ["id"], limit: 3 }),
        );
        expect(executeSpy).toHaveBeenCalledTimes(2);
      });

      it("flags a read the warehouse cut at its byte limit and counts every match", async () => {
        vi.spyOn(databricksPort, "executeSqlQuery").mockImplementation((_schema, sql) =>
          Promise.resolve(
            success(
              sql.startsWith("SELECT COUNT")
                ? { columns, rows: [["9"]], totalRows: 1, truncated: false }
                : { columns, rows: [["1"], ["2"]], totalRows: 2, truncated: true },
            ),
          ),
        );

        const result = await repository.getTableData({ ...baseParams, columns: ["id"] });

        assertSuccess(result);
        expect(result.value[0].data).toMatchObject({
          rows: [{ id: "1" }, { id: "2" }],
          totalRows: 9,
          truncated: true,
        });
      });

      it("refuses a page the warehouse cut at its byte limit rather than return it short", async () => {
        vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
          success({ columns, rows: [["1"]], totalRows: 1, truncated: true }),
        );

        const result = await repository.getTableData({ ...baseParams, page: 1, pageSize: 50 });

        assertFailure(result);
        expect(result.error.code).toBe("PAGE_TOO_LARGE");
      });

      it("reads no count when every match fits under the ceiling", async () => {
        const executeSpy = answer([["1"], ["2"]], 2);

        const result = await repository.getTableData({ ...baseParams, columns: ["id"], limit: 2 });

        assertSuccess(result);
        expect(result.value[0].data).toMatchObject({ totalRows: 2, truncated: false });
        expect(executeSpy).toHaveBeenCalledTimes(1);
      });

      it("applies the same ceiling to aggregated reads", async () => {
        answer([["a"], ["b"]], 5);

        const result = await repository.getTableData({
          ...baseParams,
          aggregation: { groupBy: [{ column: "id" }] },
          limit: 1,
        });

        assertSuccess(result);
        expect(result.value[0].data).toMatchObject({
          rows: [{ id: "a" }],
          totalRows: 5,
          truncated: true,
        });
        expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
          expect.objectContaining({ aggregation: { groupBy: [{ column: "id" }] }, limit: 2 }),
        );
      });

      it("fails the read when the count behind a truncated read fails", async () => {
        const error = AppError.internal("count failed");
        vi.spyOn(databricksPort, "executeSqlQuery").mockImplementation((_schema, sql) =>
          Promise.resolve(
            sql.startsWith("SELECT COUNT")
              ? failure(error)
              : success({ columns, rows: [["1"], ["2"]], totalRows: 2, truncated: false }),
          ),
        );

        const result = await repository.getTableData({ ...baseParams, columns: ["id"], limit: 1 });

        assertFailure(result);
        expect(result.error).toBe(error);
      });
    });

    it("should handle macro tables with both schemas", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "macro_123",
          tableType: "macro",
          displayName: null,
          rowCount: 50,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: "STRUCT<output: STRING>",
          questionsSchema: "STRUCT<q1: STRING>",
          customMetadataSchema: null,
        },
      ];

      const mockQuery = `SELECT * FROM ${databricksPort.CENTRUM_SCHEMA_NAME}.${databricksPort.MACRO_DATA_TABLE_NAME}`;
      const mockSchemaData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"]],
        totalRows: 1,
        truncated: false,
      };

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success(mockQuery));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(mockSchemaData));

      const result = await repository.getTableData({
        ...baseParams,
        tableName: "macro_123",
      });

      expect(result.isSuccess()).toBe(true);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith({
        baseColumns: VIEW_COLUMNS,
        tableName: "macro_123",
        tableType: "macro",
        experimentId,
        columns: undefined,
        variants: [
          { columnName: "macro_output", schema: "STRUCT<output: STRING>", suffix: "output" },
          { columnName: "questions_data", schema: "STRUCT<q1: STRING>", suffix: "answer" },
        ],
        reservedColumns: VIEW_COLUMNS,
        exceptColumns: [
          "experiment_id",
          "raw_id",
          "macro_id",
          "macro_name",
          "macro_filename",
          "date",
          "custom_metadata",
        ],
        ordering: undefined,
        limit: 5,
        offset: 0,
      });
    });

    it("reads a payload field named like a view column under a suffixed key and tags it", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([
          {
            identifier: "macro_123",
            tableType: "macro",
            displayName: null,
            rowCount: 50,
            latestRowAt: null,
            schemaRevision: null,
            macroSchema: "OBJECT<device: STRING, phi2: DOUBLE>",
            questionsSchema: null,
            customMetadataSchema: null,
          },
        ]),
      );
      vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(
        success(["id", "device", "macro_id", "macro_output", "questions_data"]),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [
            { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
            {
              name: "device",
              type_name: "STRUCT",
              type_text: "STRUCT<serial: STRING>",
              position: 1,
            },
            { name: "device_output", type_name: "STRING", type_text: "STRING", position: 2 },
            { name: "phi2", type_name: "DOUBLE", type_text: "DOUBLE", position: 3 },
          ],
          rows: [["1", '{"serial":"28:37"}', "AmbitV003", "0.5"]],
          totalRows: 1,
          truncated: false,
        }),
      );

      const result = await repository.getTableData({ ...baseParams, tableName: "macro_123" });

      assertSuccess(result);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          variants: [
            {
              columnName: "macro_output",
              schema: "OBJECT<device: STRING, phi2: DOUBLE>",
              suffix: "output",
            },
          ],
          reservedColumns: ["id", "device"],
        }),
      );
      expect(result.value[0].data?.columns).toEqual([
        { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
        { name: "device", type_name: "STRUCT", type_text: "STRUCT<serial: STRING>", position: 1 },
        {
          name: "device_output",
          type_name: "STRING",
          type_text: "STRING",
          position: 2,
          renamedFrom: { name: "device", source: "macro_output" },
        },
        { name: "phi2", type_name: "DOUBLE", type_text: "DOUBLE", position: 3 },
      ]);
      expect(result.value[0].data?.rows[0]).toMatchObject({
        device: '{"serial":"28:37"}',
        device_output: "AmbitV003",
      });
    });

    it("looks each view's columns up once across reads with and without payloads", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([
          {
            identifier: "macro_123",
            tableType: "macro",
            displayName: null,
            rowCount: 50,
            latestRowAt: null,
            schemaRevision: null,
            macroSchema: "OBJECT<phi2: DOUBLE>",
            questionsSchema: null,
            customMetadataSchema: null,
          },
          {
            identifier: "device",
            tableType: "static",
            displayName: null,
            rowCount: 5,
            latestRowAt: null,
            schemaRevision: null,
            macroSchema: null,
            questionsSchema: null,
            customMetadataSchema: null,
          },
        ]),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({ columns: [], rows: [], totalRows: 0, truncated: false }),
      );

      await repository.getTableData({ ...baseParams, tableName: "macro_123" });
      await repository.getTableData({
        ...baseParams,
        tableName: "macro_123",
        page: 2,
        pageSize: 5,
      });
      await repository.getTableData({ ...baseParams, tableName: "device" });

      expect(databricksPort.getExperimentTableColumns).toHaveBeenCalledTimes(2);
      expect(databricksPort.getExperimentTableColumns).toHaveBeenCalledWith("macro", "macro_123");
      expect(databricksPort.getExperimentTableColumns).toHaveBeenCalledWith("static", "device");
    });

    it("should exclude macro_output when schema is missing for macro tables", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "macro_123",
          tableType: "macro",
          displayName: null,
          rowCount: 50,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: "STRUCT<q1: STRING>",
          customMetadataSchema: null,
        },
      ];

      const mockQuery = `SELECT * FROM ${databricksPort.CENTRUM_SCHEMA_NAME}.${databricksPort.MACRO_DATA_TABLE_NAME}`;
      const mockSchemaData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"]],
        totalRows: 1,
        truncated: false,
      };

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success(mockQuery));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(mockSchemaData));

      const result = await repository.getTableData({
        ...baseParams,
        tableName: "macro_123",
      });

      expect(result.isSuccess()).toBe(true);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith({
        baseColumns: VIEW_COLUMNS,
        tableName: "macro_123",
        tableType: "macro",
        experimentId,
        columns: undefined,
        variants: [
          { columnName: "questions_data", schema: "STRUCT<q1: STRING>", suffix: "answer" },
        ],
        reservedColumns: VIEW_COLUMNS,
        exceptColumns: [
          "experiment_id",
          "raw_id",
          "macro_id",
          "macro_name",
          "macro_filename",
          "date",
          "macro_output",
          "custom_metadata",
        ],
        ordering: undefined,
        limit: 5,
        offset: 0,
      });
    });

    it("should exclude questions_data when schema is missing", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      const mockQuery = `SELECT * FROM ${databricksPort.CENTRUM_SCHEMA_NAME}.${databricksPort.RAW_DATA_TABLE_NAME}`;
      const mockSchemaData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"]],
        totalRows: 1,
        truncated: false,
      };

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success(mockQuery));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(mockSchemaData));

      const result = await repository.getTableData(baseParams);

      expect(result.isSuccess()).toBe(true);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith({
        baseColumns: VIEW_COLUMNS,
        tableName: "raw_data",
        tableType: "static",
        experimentId,
        columns: undefined,
        variants: undefined,
        exceptColumns: ["experiment_id", "questions_data", "custom_metadata"],
        ordering: undefined,
        limit: 5,
        offset: 0,
      });
    });

    it("should handle device table type correctly", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "device",
          tableType: "static",
          displayName: null,
          rowCount: 10,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      const mockQuery = `SELECT * FROM ${databricksPort.CENTRUM_SCHEMA_NAME}.${databricksPort.DEVICE_DATA_TABLE_NAME}`;
      const mockSchemaData = {
        columns: [{ name: "device_id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["device1"]],
        totalRows: 1,
        truncated: false,
      };

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success(mockQuery));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(mockSchemaData));

      const result = await repository.getTableData({
        ...baseParams,
        tableName: "device",
      });

      expect(result.isSuccess()).toBe(true);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith({
        baseColumns: VIEW_COLUMNS,
        tableName: "device",
        tableType: "static",
        experimentId,
        columns: undefined,
        variants: undefined,
        exceptColumns: ["experiment_id"],
        ordering: undefined,
        limit: 5,
        offset: 0,
      });
    });

    it("should return failure when executeSqlQuery fails for full table data", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      const error = AppError.internal("SQL execution failed");

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(
        success(`SELECT * FROM table`),
      );
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(failure(error));

      const result = await repository.getTableData({
        ...baseParams,
        columns: ["id", "value"],
      });

      expect(result.isSuccess()).toBe(false);
      if (result.isFailure()) {
        expect(result.error).toBe(error);
      }
    });
  });

  describe("table shape", () => {
    const readParams = {
      experimentId: faker.string.uuid(),
      experiment: mockExperiment,
      source: WAREHOUSE,
    };
    const macroTable: ExperimentTableMetadata = {
      identifier: "macro_123",
      tableType: "macro",
      displayName: null,
      rowCount: 50,
      latestRowAt: null,
      schemaRevision: null,
      macroSchema: "OBJECT<phi2: DOUBLE>",
      questionsSchema: null,
      customMetadataSchema: null,
    };
    const emptyData = { columns: [], rows: [], totalRows: 0, truncated: false };
    const schemaLessUpload: ExperimentTableMetadata = {
      identifier: "upload_1",
      tableType: "upload",
      displayName: null,
      rowCount: 5,
      latestRowAt: null,
      schemaRevision: null,
    };

    it("runs an aggregation over the table with its payload flattened", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([macroTable]),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(emptyData));
      const aggregation = { groupBy: [{ column: "phi2" }], functions: [] };

      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId: faker.string.uuid(),
        experiment: mockExperiment,
        tableName: "macro_123",
        aggregation,
      });

      assertSuccess(result);
      expect(result.value[0].totalPages).toBe(1);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          aggregation,
          variants: [
            { columnName: "macro_output", schema: "OBJECT<phi2: DOUBLE>", suffix: "output" },
          ],
          reservedColumns: VIEW_COLUMNS,
        }),
      );
    });

    it.each([
      { orderBy: "timestamp", rowId: "id" },
      { orderBy: "id", rowId: undefined },
    ])(
      "breaks ties by the row id on a table with no payload, unless sorting by $orderBy",
      async ({ orderBy, rowId }) => {
        vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
          success([{ ...macroTable, macroSchema: null }]),
        );
        const build = vi
          .spyOn(databricksPort, "buildExperimentQuery")
          .mockReturnValue(success("SELECT 1"));
        vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(emptyData));

        const result = await repository.getTableData({
          ...readParams,
          tableName: "macro_123",
          page: 1,
          pageSize: 5,
          orderBy,
        });

        assertSuccess(result);
        expect(build.mock.calls[0][0].reservedColumns).toBeUndefined();
        expect(build.mock.calls[0][0].ordering?.rowId).toBe(rowId);
      },
    );

    it("breaks ties by the row id on an upload table with no schema", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([schemaLessUpload]),
      );
      const build = vi
        .spyOn(databricksPort, "buildExperimentQuery")
        .mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(emptyData));

      const result = await repository.getTableData({
        ...readParams,
        tableName: "upload_1",
        page: 1,
        pageSize: 5,
        orderBy: "uploaded_at",
      });

      assertSuccess(result);
      expect(databricksPort.getExperimentTableColumns).toHaveBeenCalledWith("upload", "upload_1");
      expect(build.mock.calls[0][0].ordering?.rowId).toBe("id");
    });

    it("passes on a query-builder failure for an aggregation and for a chart read", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([macroTable]),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(
        failure(AppError.badRequest("bad column", "INVALID_QUERY_INPUT")),
      );
      const params = {
        experimentId: faker.string.uuid(),
        experiment: mockExperiment,
        tableName: "macro_123",
        source: WAREHOUSE,
      };

      const aggregated = await repository.getTableData({
        ...params,
        aggregation: { groupBy: [{ column: "phi2" }], functions: [] },
      });
      const charted = await repository.getTableData({ ...params, columns: ["phi2"] });

      assertFailure(aggregated);
      assertFailure(charted);
      expect(charted.error.code).toBe("INVALID_QUERY_INPUT");
    });

    it("flattens an upload table's rows and its custom metadata, each with its suffix", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([
          {
            identifier: "upload_1",
            tableType: "upload",
            displayName: null,
            rowCount: 5,
            latestRowAt: null,
            schemaRevision: null,
            customMetadataSchema: "OBJECT<plot: STRING>",
            uploadSchema: "OBJECT<id: STRING, leaf: DOUBLE>",
          },
        ]),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(emptyData));

      await repository.getTableData({ ...readParams, tableName: "upload_1" });

      expect(databricksPort.getExperimentTableColumns).toHaveBeenCalledWith("upload", "upload_1");
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          variants: [
            { columnName: "custom_metadata", schema: "OBJECT<plot: STRING>", suffix: "metadata" },
            {
              columnName: "uploaded_data",
              schema: "OBJECT<id: STRING, leaf: DOUBLE>",
              suffix: "upload",
            },
          ],
        }),
      );
    });

    it("hides an upload table's payload when it has no schema", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([schemaLessUpload]),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(emptyData));

      await repository.getTableData({ ...readParams, tableName: "upload_1" });

      const [query] = vi.mocked(databricksPort.buildExperimentQuery).mock.calls[0];
      expect(query.variants).toBeUndefined();
      expect(query.exceptColumns).toContain("uploaded_data");
      expect(query.exceptColumns).toContain("custom_metadata");
    });

    it("fails a read when the view's columns cannot be looked up", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([macroTable]),
      );
      vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(
        failure(AppError.internal("warehouse unavailable")),
      );

      const result = await repository.getTableData({ ...readParams, tableName: "macro_123" });

      assertFailure(result);
      expect(result.error.message).toBe("warehouse unavailable");
    });
  });

  describe("late payload pages", () => {
    const largeMacroTable: ExperimentTableMetadata = {
      identifier: "macro_123",
      tableType: "macro",
      displayName: null,
      rowCount: 500_000,
      latestRowAt: null,
      schemaRevision: null,
      macroSchema: "OBJECT<phi2: DOUBLE>",
      questionsSchema: null,
      customMetadataSchema: null,
    };
    const idColumn = { name: "id", type_name: "INT", type_text: "INT", position: 0 };
    const phi2Column = { name: "phi2", type_name: "DOUBLE", type_text: "DOUBLE", position: 1 };
    const table = (
      columns: { name: string; type_name: string; type_text: string; position: number }[],
      rows: (string | null)[][],
    ) => ({ columns, rows, totalRows: rows.length, truncated: false });

    /**
     * Answers the id pick with `ids`, the lookup by id with `rows`, a COUNT with 9 and anything
     * else with one full row, failing the statements `failOn` picks; returns every statement in
     * the order it started.
     */
    const answer = (
      ids: string[],
      rows: (string | null)[][],
      failOn: (sql: string) => boolean = () => false,
    ) => {
      const statements: string[] = [];
      vi.spyOn(databricksPort, "executeSqlQuery").mockImplementation((_schema, sql) => {
        statements.push(sql);
        if (failOn(sql)) {
          return Promise.resolve(failure(AppError.internal("warehouse unavailable")));
        }
        if (sql.startsWith("SELECT COUNT")) {
          return Promise.resolve(success(table([idColumn], [["9"]])));
        }
        if (sql.includes("`id` IN (")) {
          return Promise.resolve(success(table([idColumn, phi2Column], rows)));
        }
        if (sql.startsWith("SELECT `id`\n")) {
          return Promise.resolve(
            success(
              table(
                [idColumn],
                ids.map((id) => [id]),
              ),
            ),
          );
        }
        return Promise.resolve(success(table([idColumn, phi2Column], [["1", "0.5"]])));
      });
      return statements;
    };

    const readPage = (metadata: ExperimentTableMetadata, extra: object = {}) => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([metadata]));
      return repository.getTableData({
        source: WAREHOUSE,
        ...{ experimentId: faker.string.uuid(), experiment: mockExperiment },
        tableName: metadata.identifier,
        page: 1,
        pageSize: 3,
        orderBy: "timestamp",
        orderDirection: "DESC",
        ...extra,
      });
    };

    it("picks a large table's page by id, then reads only those rows, in the picked order", async () => {
      const statements = answer(
        ["3", "1", "2"],
        [
          ["1", "0.1"],
          ["2", "0.2"],
          ["3", "0.3"],
        ],
      );
      const logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

      const result = await readPage(largeMacroTable);

      assertSuccess(result);
      expect(statements).toHaveLength(2);
      expect(statements[0]).toMatch(/^SELECT `id`\n/);
      expect(statements[0]).toContain("ORDER BY `timestamp` DESC");
      expect(statements[0]).toContain("LIMIT 3");
      expect(statements[1]).toContain("`id` IN ('3', '1', '2')");
      expect(statements[1]).not.toContain("ORDER BY");
      expect(statements[1]).not.toContain("LIMIT");
      expect(result.value[0].data?.rows.map((row) => row.id)).toEqual(["3", "1", "2"]);
      expect(result.value[0].totalRows).toBe(500_000);
      expect(logSpy).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "page-late-payload", droppedRows: 0 }),
      );
    });

    it("drops a row outside the page that shares an id, and keeps a page's repeated id", async () => {
      answer(
        ["7", "9", "9"],
        [
          ["7", "a"],
          ["7", "b"],
          ["9", "x"],
          ["9", "y"],
        ],
      );
      const logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

      const result = await readPage(largeMacroTable);

      assertSuccess(result);
      expect(result.value[0].data?.rows.map((row) => [row.id, row.phi2])).toEqual([
        ["7", "a"],
        ["9", "x"],
        ["9", "y"],
      ]);
      expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ droppedRows: 1 }));
    });

    it("reads a page that picks no ids as one statement, so it keeps the table's columns", async () => {
      const statements = answer([], []);

      const result = await readPage(largeMacroTable);

      assertSuccess(result);
      expect(statements).toHaveLength(2);
      expect(statements[1]).not.toContain("IN (");
      expect(statements[1]).toContain("LIMIT 3");
      expect(result.value[0].data?.columns.map((column) => column.name)).toEqual(["id", "phi2"]);
    });

    it("keeps one statement for a small table and for a projection without the row id", async () => {
      const small = answer(["1"], [["1", "0.5"]]);
      await readPage({ ...largeMacroTable, rowCount: 100 });
      expect(small).toHaveLength(1);

      const withoutId = answer(["1"], [["1", "0.5"]]);
      await readPage(largeMacroTable, {
        columns: ["phi2"],
        filters: [{ column: "phi2", operator: "greater_than", value: 0.1 }],
      });
      expect(withoutId.some((sql) => sql.startsWith("SELECT `id`\n"))).toBe(false);
    });

    it("counts a filtered page alongside its id pick, then reads the rows", async () => {
      const statements = answer(["3"], [["3", "0.3"]]);

      const result = await readPage(largeMacroTable, {
        filters: [{ column: "phi2", operator: "greater_than", value: 0.1 }],
      });

      assertSuccess(result);
      expect(statements).toHaveLength(3);
      expect(statements.slice(0, 2).some((sql) => sql.startsWith("SELECT COUNT"))).toBe(true);
      expect(statements.slice(0, 2).some((sql) => sql.startsWith("SELECT `id`\n"))).toBe(true);
      expect(statements[2]).toContain("`id` IN ('3')");
      expect(statements[1]).toContain("> 0.1");
      expect(statements[2]).not.toContain("> 0.1");
      expect(result.value[0].totalRows).toBe(9);
    });

    it.each([
      ["the count", (sql: string) => sql.startsWith("SELECT COUNT")],
      ["the id pick", (sql: string) => sql.startsWith("SELECT `id`\n")],
      ["the lookup by id", (sql: string) => sql.includes("`id` IN (")],
    ])("fails a filtered page when %s fails", async (_step, failOn) => {
      answer(["3"], [["3", "0.3"]], failOn);

      const result = await readPage(largeMacroTable, {
        filters: [{ column: "phi2", operator: "greater_than", value: 0.1 }],
      });

      assertFailure(result);
      expect(result.error.message).toBe("warehouse unavailable");
    });

    it.each([
      ["the id pick", (query: ExperimentQuery) => query.columns?.[0] === "id"],
      ["the lookup by id", (query: ExperimentQuery) => query.filters?.[0]?.operator === "in"],
      ["a small table's page", () => true],
    ])("fails a page when building %s fails", async (step, failOn) => {
      answer(["3"], [["3", "0.3"]]);
      vi.spyOn(databricksPort, "buildExperimentQuery").mockImplementation((query) => {
        if (failOn(query)) {
          return failure(AppError.badRequest("bad column", "INVALID_QUERY_INPUT"));
        }
        return success(query.columns?.[0] === "id" ? "SELECT `id`\nFROM t" : "SELECT * FROM t");
      });
      const table =
        step === "a small table's page" ? { ...largeMacroTable, rowCount: 100 } : largeMacroTable;

      const result = await readPage(table);

      assertFailure(result);
      expect(result.error.code).toBe("INVALID_QUERY_INPUT");
    });

    it("looks an upload row up by an id past 2^53 exactly", async () => {
      const statements = answer(["9223361202566982180"], [["9223361202566982180", "0.5"]]);

      await readPage({
        ...largeMacroTable,
        identifier: "upload_table_1",
        tableType: "upload",
        macroSchema: null,
        uploadSchema: "OBJECT<phi2: DOUBLE>",
      });

      expect(statements[1]).toContain("`id` IN ('9223361202566982180')");
    });
  });

  describe("edge cases and error paths", () => {
    const experimentId = faker.string.uuid();

    it("should handle exceptColumns being empty", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "device",
          tableType: "static",
          displayName: null,
          rowCount: 10,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      const mockQuery = `SELECT * FROM ${databricksPort.CENTRUM_SCHEMA_NAME}.${databricksPort.DEVICE_DATA_TABLE_NAME}`;
      const mockSchemaData = {
        columns: [{ name: "id", type_name: "string", type_text: "string", position: 0 }],
        rows: [["1"]],
        totalRows: 1,
        truncated: false,
      };

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success(mockQuery));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(mockSchemaData));

      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId,
        experiment: mockExperiment,
        tableName: "device",
      });

      expect(result.isSuccess()).toBe(true);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          tableType: "static",
          exceptColumns: ["experiment_id"],
        }),
      );
    });

    it("should handle SQL execution failure in getTableDataPage", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 100,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      const error = AppError.internal("SQL execution failed");

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(
        success(`SELECT * FROM table`),
      );
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(failure(error));

      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        page: 1,
        pageSize: 5,
      });

      expect(result.isSuccess()).toBe(false);
      if (result.isFailure()) {
        expect(result.error).toBe(error);
      }
    });

    it("should return failure when table config is not found for unknown static table", async () => {
      const mockMetadata: ExperimentTableMetadata[] = [
        {
          identifier: "unknown_table",
          tableType: "static",
          displayName: null,
          rowCount: 10,
          latestRowAt: null,
          schemaRevision: null,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];

      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(mockMetadata),
      );

      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId,
        experiment: mockExperiment,
        tableName: "unknown_table",
      });

      expect(result.isSuccess()).toBe(false);
      if (result.isFailure()) {
        expect(result.error.code).toBe("UNKNOWN_TABLE_CONFIG");
      }
    });
  });

  describe("getDistinctColumnValues", () => {
    const experimentId = faker.string.uuid();
    const baseParams = {
      experimentId,
      experiment: mockExperiment,
      tableName: "raw_data",
      column: "site",
      limit: 3,
      source: WAREHOUSE,
    };
    const metadata: ExperimentTableMetadata[] = [
      {
        identifier: "raw_data",
        tableType: "static",
        displayName: null,
        rowCount: 10,
        latestRowAt: null,
        schemaRevision: null,
        macroSchema: null,
        questionsSchema: null,
        customMetadataSchema: null,
      },
    ];

    function mockRows(values: (string | null)[], typeText = "STRING") {
      return {
        columns: [{ name: "site", type_name: typeText, type_text: typeText, position: 0 }],
        rows: values.map((v) => [v]),
        totalRows: values.length,
        truncated: false,
      };
    }

    it("strips nulls/blanks and preserves string-column values verbatim", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success(mockRows(["alpha", null, "", "007"])),
      );

      const result = await repository.getDistinctColumnValues({ ...baseParams, limit: 10 });

      assertSuccess(result);
      expect(result.value).toEqual({ values: ["alpha", "007"], truncated: false });
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          tableName: "raw_data",
          tableType: "static",
          experimentId,
          columns: ["site"],
          distinct: true,
          ordering: { column: "site", direction: "ASC", rowId: "id" },
          limit: 11,
        }),
      );
    });

    it("projects device names before distinct, sorting and paging", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success(mockRows(["Bench (d1)", "Bench (d2)"])),
      );

      const result = await repository.getDistinctColumnValues({
        ...baseParams,
        column: "device",
        offset: 200,
      });

      assertSuccess(result);
      expect(result.value.values).toEqual(["Bench (d1)", "Bench (d2)"]);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          columns: ["device.serial_number"],
          distinct: undefined,
          limit: undefined,
          offset: undefined,
        }),
      );
      expect(databricksPort.executeSqlQuery).toHaveBeenCalledWith(
        expect.any(String),
        "SELECT DISTINCT `serial_number` FROM (SELECT ...) AS device_names WHERE `serial_number` IS NOT NULL AND trim(`serial_number`) <> '' ORDER BY lower(`serial_number`) ASC, `serial_number` ASC LIMIT 4 OFFSET 200",
      );
    });

    it.each(["static", "macro"] as const)(
      "builds executable device-name projection for a %s table",
      async (tableType) => {
        vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
          success([
            {
              ...metadata[0],
              tableType,
              macroSchema: tableType === "macro" ? "OBJECT<device: STRING>" : null,
            },
          ]),
        );
        const execute = vi
          .spyOn(databricksPort, "executeSqlQuery")
          .mockResolvedValue(success(mockRows(["Ambit (d2)", "Ambit (d3)"])));
        const result = await repository.getDistinctColumnValues({
          ...baseParams,
          column: "device",
          offset: 200,
        });
        assertSuccess(result);
        expect(execute.mock.calls[0][1]).toContain("SELECT `device`.`serial_number`");
        expect(execute.mock.calls[0][1]).toContain("SELECT DISTINCT `serial_number`");
        expect(execute.mock.calls[0][1]).toContain("WHERE `experiment_id` =");
        expect(execute.mock.calls[0][1]).toContain(
          "ORDER BY lower(`serial_number`) ASC, `serial_number` ASC LIMIT 4 OFFSET 200",
        );
      },
    );

    it("rejects nonzero offsets for non-device columns", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      const result = await repository.getDistinctColumnValues({ ...baseParams, offset: 200 });
      assertFailure(result);
      expect(result.error.message).toContain("only for device columns");
    });

    it("coerces values to numbers only for a numeric column", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success(mockRows(["42", "3.5", null], "DOUBLE")),
      );

      const result = await repository.getDistinctColumnValues(baseParams);

      assertSuccess(result);
      expect(result.value).toEqual({ values: [42, 3.5], truncated: false });
    });

    it("flags values the warehouse cut at its byte limit", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({ ...mockRows(["a"]), truncated: true }),
      );

      const result = await repository.getDistinctColumnValues(baseParams);

      assertSuccess(result);
      expect(result.value).toEqual({ values: ["a"], truncated: true });
    });

    it("flags truncation and trims to the requested limit", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success(mockRows(["a", "b", "c", "d"])),
      );

      const result = await repository.getDistinctColumnValues(baseParams);

      assertSuccess(result);
      expect(result.value).toEqual({ values: ["a", "b", "c"], truncated: true });
    });

    it("pseudonymises contributor names when the experiment anonymizes contributors", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success(
          mockRows(
            [JSON.stringify({ id: "u1", name: "Alice", avatar: "https://a" })],
            WellKnownColumnTypes.CONTRIBUTOR,
          ),
        ),
      );

      const result = await repository.getDistinctColumnValues({
        ...baseParams,
        experiment: { ...mockExperiment, anonymizeContributors: true },
      });

      assertSuccess(result);
      const [value] = result.value.values;
      const parsed = JSON.parse(String(value)) as { id: string; name: string; avatar: null };
      expect(parsed.id).toMatch(/^Contributor-[0-9A-F]{6}$/);
      expect(parsed.name).toBe(parsed.id);
      expect(parsed.avatar).toBeNull();
    });

    it("propagates a metadata lookup failure", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        failure(AppError.internal("boom")),
      );

      const result = await repository.getDistinctColumnValues(baseParams);
      assertFailure(result);
    });

    it("returns notFound when the table is absent from metadata", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([]));

      const result = await repository.getDistinctColumnValues(baseParams);
      assertFailure(result);
      expect(result.error.code).toBe("NOT_FOUND");
    });

    it.each(["site", "device"])("propagates a %s query-builder failure", async (column) => {
      const error = AppError.badRequest("bad query");
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(failure(error));
      const execute = vi.spyOn(databricksPort, "executeSqlQuery");

      const result = await repository.getDistinctColumnValues({ ...baseParams, column });
      assertFailure(result);
      expect(result.error).toBe(error);
      expect(execute).not.toHaveBeenCalled();
    });

    it("propagates an executeSqlQuery failure", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        failure(AppError.internal("UNRESOLVED_COLUMN")),
      );

      const result = await repository.getDistinctColumnValues(baseParams);
      assertFailure(result);
    });
  });

  describe("getTableColumns", () => {
    const experimentId = faker.string.uuid();
    const params = { experimentId, tableName: "raw_data", source: WAREHOUSE };
    const columns = [
      { name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP", position: 0 },
      { name: "temp", type_name: "DOUBLE", type_text: "DOUBLE", position: 1 },
    ];

    function metadataAt(schemaRevision: string | null): ExperimentTableMetadata[] {
      return [
        {
          identifier: "raw_data",
          tableType: "static",
          displayName: null,
          rowCount: 10,
          latestRowAt: null,
          schemaRevision,
          macroSchema: null,
          questionsSchema: null,
          customMetadataSchema: null,
        },
      ];
    }

    beforeEach(() => {
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(
        success("SELECT * FROM raw_data LIMIT 1"),
      );
    });

    it("reads the columns once per schema revision", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(metadataAt("r1")),
      );
      const executeSpy = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(success({ columns, rows: [], totalRows: 0, truncated: false }));

      const first = await repository.getTableColumns(params);
      const second = await repository.getTableColumns(params);

      assertSuccess(first);
      assertSuccess(second);
      expect(second.value.columns).toEqual(columns);
      expect(executeSpy).toHaveBeenCalledTimes(1);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({ tableName: "raw_data", limit: 1 }),
      );
    });

    it("reads them again once the schema revision moves", async () => {
      const metadataSpy = vi
        .spyOn(databricksPort, "getExperimentTableMetadata")
        .mockResolvedValue(success(metadataAt("r1")));
      const executeSpy = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(success({ columns, rows: [], totalRows: 0, truncated: false }));

      await repository.getTableColumns(params);
      metadataSpy.mockResolvedValue(success(metadataAt("r2")));
      await testApp.module
        .get<CachePort>(CACHE_PORT)
        .invalidate(`table-metadata:warehouse:${experimentId}`);
      await repository.getTableColumns(params);

      expect(executeSpy).toHaveBeenCalledTimes(2);
    });

    it("does not cache a failed read", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(metadataAt("r1")),
      );
      const error = AppError.internal("warehouse unavailable");
      const executeSpy = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValueOnce(failure(error))
        .mockResolvedValueOnce(success({ columns, rows: [], totalRows: 0, truncated: false }));

      const first = await repository.getTableColumns(params);
      const second = await repository.getTableColumns(params);

      assertFailure(first);
      expect(first.error).toBe(error);
      assertSuccess(second);
      expect(second.value.columns).toEqual(columns);
      expect(executeSpy).toHaveBeenCalledTimes(2);
    });

    it("describes a renamed payload field the way a data read does", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([
          {
            ...metadataAt("r1")[0],
            identifier: "macro_123",
            tableType: "macro",
            macroSchema: "OBJECT<device: STRING, phi2: DOUBLE>",
          },
        ]),
      );
      vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(
        success(["id", "device", "macro_id", "macro_output", "questions_data"]),
      );
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [
            {
              name: "device",
              type_name: "STRUCT",
              type_text: "STRUCT<serial: STRING>",
              position: 0,
            },
            { name: "device_output", type_name: "STRING", type_text: "STRING", position: 1 },
          ],
          rows: [],
          totalRows: 0,
          truncated: false,
        }),
      );

      const result = await repository.getTableColumns({
        experimentId,
        tableName: "macro_123",
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(result.value.columns[1]).toEqual({
        name: "device_output",
        type_name: "STRING",
        type_text: "STRING",
        position: 1,
        renamedFrom: { name: "device", source: "macro_output" },
      });
    });

    it("returns notFound when the table is absent from metadata", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([]));

      const result = await repository.getTableColumns(params);

      assertFailure(result);
      expect(result.error.code).toBe("NOT_FOUND");
    });
  });
  describe("question answer sorting policy", () => {
    const empty = { columns: [], rows: [], totalRows: 0, truncated: false };
    const params = {
      experimentId: faker.string.uuid(),
      experiment: mockExperiment,
      page: 1,
      pageSize: 5,
      source: WAREHOUSE,
    };

    it.each([
      { source: "question", orderBy: "q", questionsSchema: "OBJECT<q: STRING>", numeric: true },
      {
        source: "empty ordering",
        orderBy: "",
        questionsSchema: "OBJECT<q: STRING>",
        numeric: false,
      },
      {
        source: "base collision",
        orderBy: "id_answer",
        questionsSchema: "OBJECT<id: STRING>",
        numeric: true,
      },
      {
        source: "case collision",
        orderBy: "ID_answer",
        questionsSchema: "OBJECT<ID: STRING>",
        numeric: true,
      },
      {
        source: "macro collision",
        orderBy: "q_answer_2",
        questionsSchema: "OBJECT<q: STRING>",
        macroSchema: "OBJECT<q: STRING, q_answer: STRING>",
        numeric: true,
      },
      {
        source: "native integer",
        orderBy: "q",
        questionsSchema: "OBJECT<q: BIGINT>",
        numeric: false,
      },
      {
        source: "native double",
        orderBy: "q",
        questionsSchema: "OBJECT<q: DOUBLE>",
        numeric: false,
        number: true,
      },
      {
        source: "native boolean",
        orderBy: "q",
        questionsSchema: "OBJECT<q: BOOLEAN>",
        numeric: false,
      },
      {
        source: "mixed types",
        orderBy: "q",
        questionsSchema: "OBJECT<q: VARIANT>",
        numeric: false,
      },
      {
        source: "macro output",
        orderBy: "q",
        questionsSchema: "OBJECT<q: STRING>",
        macroSchema: "OBJECT<q: STRING>",
        numeric: false,
      },
      {
        source: "metadata answer suffix",
        orderBy: "q_answer",
        questionsSchema: "OBJECT<q: STRING>",
        customMetadataSchema: "OBJECT<q_answer: STRING>",
        numeric: false,
      },
    ])(
      "uses the resolved source for $source",
      async ({ orderBy, questionsSchema, macroSchema, customMetadataSchema, numeric, number }) => {
        vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
          success([
            {
              identifier: "fixture",
              tableType: "macro",
              displayName: null,
              rowCount: 100,
              latestRowAt: null,
              schemaRevision: null,
              questionsSchema,
              macroSchema,
              customMetadataSchema,
            },
          ]),
        );
        const build = vi
          .spyOn(databricksPort, "buildExperimentQuery")
          .mockReturnValue(success("SELECT 1"));
        vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(empty));
        const result = await repository.getTableData({ ...params, tableName: "fixture", orderBy });
        assertSuccess(result);
        if (orderBy === "") expect(build.mock.calls[0][0].ordering).toBeUndefined();
        const mode = numeric ? "numericString" : number ? "number" : undefined;
        expect(build.mock.calls[0][0].ordering?.mode).toEqual(mode ? { kind: mode } : undefined);
        if (orderBy !== "") expect(build.mock.calls[0][0].ordering?.rowId).toBe("id");
      },
    );

    it("applies the same policy to the distinct picker", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([
          {
            identifier: "raw_data",
            tableType: "static",
            displayName: null,
            rowCount: 100,
            latestRowAt: null,
            schemaRevision: null,
            questionsSchema: "OBJECT<q: STRING>",
          },
        ]),
      );
      const build = vi
        .spyOn(databricksPort, "buildExperimentQuery")
        .mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(empty));
      const result = await repository.getDistinctColumnValues({
        ...params,
        source: WAREHOUSE,
        tableName: "raw_data",
        column: "q",
        limit: 5,
      });
      assertSuccess(result);
      expect(build).toHaveBeenCalledWith(
        expect.objectContaining({
          distinct: true,
          columns: ["q"],
          ordering: { column: "q", direction: "ASC", rowId: "id", mode: { kind: "numericString" } },
          limit: 6,
        }),
      );
    });

    const rawData: ExperimentTableMetadata = {
      identifier: "raw_data",
      tableType: "static",
      displayName: null,
      rowCount: 100,
      latestRowAt: null,
      schemaRevision: null,
      questionsSchema: "OBJECT<q: STRING>",
    };

    it.each(["ASC", "DESC"] as const)(
      "orders a chart's filtered rows by answer value %s before the ceiling",
      async (orderDirection) => {
        vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
          success([rawData]),
        );
        const execute = vi
          .spyOn(databricksPort, "executeSqlQuery")
          .mockResolvedValue(success(empty));
        const filters = [{ column: "q", operator: "contains" as const, value: "0" }];

        const result = await repository.getTableData({
          source: WAREHOUSE,
          experimentId: params.experimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          columns: ["id", "q"],
          filters,
          orderBy: "q",
          orderDirection,
          limit: 10,
        });

        assertSuccess(result);
        const sql = execute.mock.calls[0][1];
        expect(sql).toMatch(/^SELECT \* EXCEPT \(`__numeric_order_group`, /);
        expect(sql).toContain(
          "\nSELECT `id`, try_variant_get(`questions_data`, '$[\"q\"]', 'STRING') AS `q`, ",
        );
        expect(sql).toContain("LIKE '%0%'");
        expect(sql).toContain(
          `ORDER BY \`__numeric_order_group\` ASC, (\`__numeric_order_decimal\`) ${orderDirection}, \`__numeric_order_value\` ${orderDirection} NULLS LAST, \`__numeric_order_row\` ASC\nLIMIT 11`,
        );
      },
    );

    it("orders a grouped answer by the plain output", async () => {
      const aggregation = {
        groupBy: [{ column: "q" }],
        functions: [{ column: "id", function: "count" as const }],
      };
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([rawData]));
      const execute = vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(empty));

      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId: params.experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        aggregation,
        orderBy: "q",
        orderDirection: "DESC",
      });

      assertSuccess(result);
      const sql = execute.mock.calls[0][1];
      expect(sql).toMatch(/ORDER BY `q` DESC LIMIT 100001$/);
      expect(sql).not.toContain("DECIMAL(38, 18)");
      expect(sql).not.toContain("__numeric_order");
    });

    it("reads an empty aggregation as rows ordered by answer value", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([rawData]));
      const execute = vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(empty));

      const result = await repository.getTableData({
        ...params,
        tableName: "raw_data",
        aggregation: {},
        orderBy: "q",
      });

      assertSuccess(result);
      expect(execute.mock.calls[0][1]).toMatch(/^SELECT \* EXCEPT \(`__numeric_order_group`, /);
    });
  });
  describe("time-matched second table", () => {
    const experimentId = mockExperiment.id;
    const join = {
      tableName: "weather",
      matchColumn: "station",
      primaryTimeColumn: "timestamp",
      secondaryTimeColumn: "timestamp",
      toleranceMinutes: 5,
    };
    const column = (name: string, type_text: string) => ({
      name,
      type_name: type_text,
      type_text,
      position: 0,
    });
    const baseColumns = [
      column("id", "STRING"),
      column("timestamp", "TIMESTAMP"),
      column("station", "STRING"),
      column("contributor", WellKnownColumnTypes.CONTRIBUTOR),
    ];
    const metadata = ["raw_data", "weather"].map((identifier) => ({
      identifier,
      tableType: identifier === "raw_data" ? "static" : "upload",
      rowCount: 2,
      displayName: null,
      latestRowAt: null,
      schemaRevision: "r1",
      macroSchema: null,
      questionsSchema: null,
      customMetadataSchema: null,
      uploadSchema: null,
    })) as ExperimentTableMetadata[];

    beforeEach(() => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(metadata));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockImplementation((input) =>
        success(input.join ? "joined" : `columns ${input.tableName}`),
      );
      vi.spyOn(databricksPort, "executeSqlQuery").mockImplementation((_schema, query) =>
        Promise.resolve(
          success({
            columns:
              query === "joined"
                ? [
                    column("id", "STRING"),
                    column("second__contributor", WellKnownColumnTypes.CONTRIBUTOR),
                  ]
                : baseColumns,
            rows:
              query === "joined"
                ? [
                    [
                      "p1",
                      JSON.stringify({ id: "person", name: "Private Name", avatar: "private" }),
                    ],
                    ["p2", null],
                  ]
                : [],
            totalRows: query === "joined" ? 2 : 0,
            truncated: false,
          }),
        ),
      );
    });

    it("asks a joined read for no column the primary table's listing leaves out", async () => {
      await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        columns: ["id", "annotations"],
        join,
        source: WAREHOUSE,
      });

      const joined = vi
        .mocked(databricksPort.buildExperimentQuery)
        .mock.calls.filter(([input]) => input.join !== undefined);
      expect(joined).not.toHaveLength(0);
      expect(joined.flatMap(([input]) => input.columns ?? [])).not.toContain("payload_annotations");
    });

    it("resolves both shapes in the same experiment and describes secondary aliases", async () => {
      const result = await repository.getTableColumns({
        source: WAREHOUSE,
        experimentId,
        tableName: "raw_data",
        join,
      });
      assertSuccess(result);
      expect(result.value.columns.find((c) => c.name === "second__station")?.sourceTable).toEqual({
        tableName: "weather",
        columnName: "station",
      });
      expect(databricksPort.getExperimentTableMetadata).toHaveBeenCalledWith(experimentId, {
        includeSchemas: true,
      });
    });

    it("passes a scoped semantic secondary source and anonymizes joined contributor cells", async () => {
      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId,
        experiment: { ...mockExperiment, anonymizeContributors: true },
        tableName: "raw_data",
        columns: ["id", "second__contributor"],
        join,
      });
      assertSuccess(result);
      const data = result.value[0].data;
      if (!data) throw new Error("Expected joined data");
      const rows = data.rows;
      const contributor = rows[0].second__contributor;
      if (typeof contributor !== "string") throw new Error("Expected contributor struct");
      const parsed: unknown = JSON.parse(contributor);
      expect(parsed).toMatchObject({ avatar: null });
      expect(contributor).toMatch(/Contributor-[A-F0-9]{6}/);
      expect(rows[1]).toEqual({ id: "p2", second__contributor: null });
      expect(JSON.stringify(result.value)).not.toContain("Private Name");
      const query = vi
        .mocked(databricksPort.buildExperimentQuery)
        .mock.calls.find(([input]) => input.join)?.[0];
      expect(query?.experimentId).toBe(experimentId);
      expect(query?.join?.secondary.tableName).toBe("weather");
      expect(query?.join?.secondary.tableType).toBe("upload");
      expect(query?.join?.primaryColumns).toEqual(baseColumns.map((c) => c.name));
    });

    it("pseudonymizes secondary contributor filters and ordering", async () => {
      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId,
        experiment: { ...mockExperiment, anonymizeContributors: true },
        tableName: "raw_data",
        columns: ["second__contributor"],
        join,
        filters: [
          { column: "second__contributor.id", operator: "equals", value: "Contributor-ABC123" },
        ],
        orderBy: "second__contributor.name",
      });
      assertSuccess(result);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: [
            {
              column: "second__contributor.id",
              operator: "equals",
              value: "Contributor-ABC123",
              contributorPseudonymSalt: experimentId,
            },
          ],
          ordering: {
            column: "second__contributor.id",
            direction: "ASC",
            rowId: "id",
            mode: { kind: "pseudonym", salt: experimentId },
          },
        }),
      );
    });

    it("prefers literal dotted names over contributor paths when anonymizing a joined read", async () => {
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [
            ...baseColumns,
            column("Plant.id", "STRING"),
            column("Plant.name", "STRING"),
            column("Plant", WellKnownColumnTypes.CONTRIBUTOR),
          ],
          rows: [],
          totalRows: 0,
          truncated: false,
        }),
      );
      const filters = [{ column: "Plant.id", operator: "equals" as const, value: "literal" }];
      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId,
        experiment: { ...mockExperiment, anonymizeContributors: true },
        tableName: "raw_data",
        columns: ["Plant.id"],
        join,
        filters,
        orderBy: "Plant.name",
      });
      assertSuccess(result);
      const query = vi
        .mocked(databricksPort.buildExperimentQuery)
        .mock.calls.find(([input]) => input.join)?.[0];
      expect(query?.filters).toEqual(filters);
      expect(query?.ordering).toEqual({ column: "Plant.name", direction: "ASC", rowId: "id" });
    });

    it("rejects a secondary table absent from the experiment before querying it", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success(metadata.slice(0, 1)),
      );
      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        join,
      });
      assertFailure(result);
      expect(databricksPort.executeSqlQuery).not.toHaveBeenCalled();
    });

    it("rejects unsupported timestamp columns", async () => {
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [
            column("id", "STRING"),
            column("timestamp", "STRING"),
            column("station", "STRING"),
          ],
          rows: [],
          totalRows: 0,
          truncated: false,
        }),
      );
      const result = await repository.getTableData({
        source: WAREHOUSE,
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        join,
      });
      assertFailure(result);
      expect(result.error.message).toContain("timestamp or date");
    });
  });

  describe("reading from the store", () => {
    const experimentId = faker.string.uuid();
    const storeColumns = [
      { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
      { name: "plot", type_name: "STRING", type_text: "STRING", position: 1 },
    ];
    let servingStore: ServingStorePort;

    const largeTable: ExperimentTableMetadata = {
      identifier: "raw_data",
      tableType: "static",
      displayName: null,
      rowCount: 1_000_000,
      latestRowAt: null,
      schemaRevision: "r1",
      questionsSchema: "OBJECT<plot: STRING>",
    };

    beforeEach(() => {
      servingStore = testApp.module.get(SERVING_STORE_PORT);
      vi.spyOn(servingStore, "getExperimentTableMetadata").mockResolvedValue(success([largeTable]));
      vi.spyOn(servingStore, "getMetadataSheets").mockResolvedValue(success([]));
    });

    it("reads a large table's page in one statement, never picking it by id first", async () => {
      const execute = vi
        .spyOn(servingStore, "executeQuery")
        .mockResolvedValue(
          success({ columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false }),
        );
      const warehouse = vi.spyOn(databricksPort, "executeSqlQuery");

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        page: 2,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0][0].sql).toContain("LIMIT 10\nOFFSET 10");
      expect(warehouse).not.toHaveBeenCalled();
      expect(result.value[0]).toMatchObject({ totalRows: 1_000_000, page: 2 });
      expect(result.value[0].data?.rows).toEqual([{ id: "1", plot: "A1" }]);
    });

    it("lists a macro field named like the warehouse's phone column under the warehouse's suffix", async () => {
      const macroTable: ExperimentTableMetadata = {
        identifier: "macro_1",
        tableType: "macro",
        displayName: null,
        rowCount: 1,
        latestRowAt: null,
        schemaRevision: "r1",
        macroSchema: "OBJECT<payload_annotations: STRING, phi2: DOUBLE>",
      };
      vi.spyOn(servingStore, "getExperimentTableMetadata").mockResolvedValue(success([macroTable]));
      const execute = vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({
          columns: [
            { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
            {
              name: "payload_annotations_output",
              type_name: "STRING",
              type_text: "STRING",
              position: 1,
            },
            { name: "phi2", type_name: "DOUBLE", type_text: "DOUBLE", position: 2 },
          ],
          rows: [],
          totalRows: 0,
          truncated: false,
        }),
      );

      const result = await repository.getTableColumns({
        experimentId: faker.string.uuid(),
        tableName: "macro_1",
        source: "store",
      });

      assertSuccess(result);
      expect(execute.mock.calls.map(([query]) => query.sql).join("\n")).toContain(
        "AS `payload_annotations_output`",
      );
      expect(result.value.columns).toContainEqual(
        expect.objectContaining({
          name: "payload_annotations_output",
          renamedFrom: { name: "payload_annotations", source: "macro_output" },
        }),
      );
    });

    it("sorts a text answer by its numeric value in the store", async () => {
      const execute = vi
        .spyOn(servingStore, "executeQuery")
        .mockResolvedValue(
          success({ columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false }),
        );

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        orderBy: "plot",
        orderDirection: "DESC",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(execute.mock.calls[0][0].sql).toContain("toDecimal128OrNull");
    });

    it("counts a filtered page in the store", async () => {
      const countSql = "SELECT toString(count()) AS total";
      const execute = vi.spyOn(servingStore, "executeQuery").mockImplementation(({ sql }) =>
        Promise.resolve(
          sql.startsWith(countSql)
            ? success({
                columns: [{ name: "total", type_name: "LONG", type_text: "BIGINT", position: 0 }],
                rows: [["3"]],
                totalRows: 1,
                truncated: false,
              })
            : success({
                columns: storeColumns,
                rows: [["1", "A1"]],
                totalRows: 1,
                truncated: false,
              }),
        ),
      );

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        filters: [{ column: "plot", operator: "equals", value: "A1" }],
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(execute).toHaveBeenCalledTimes(2);
      expect(result.value[0].totalRows).toBe(3);
      expect(result.value[0].data?.rows).toEqual([{ id: "1", plot: "A1" }]);
    });

    it("refuses a store page whose cells pass the read limit, as the warehouse refuses one", async () => {
      vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({
          columns: storeColumns,
          rows: [["1", "x".repeat(PAGE_BYTE_LIMIT)]],
          totalRows: 1,
          truncated: false,
        }),
      );

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertFailure(result);
      expect(result.error).toMatchObject({
        statusCode: 400,
        code: "PAGE_TOO_LARGE",
        message: PAGE_TOO_LARGE_MESSAGE,
      });
    });

    it("pages and counts a flagged read in the store, both by its flags", async () => {
      const countSql = "SELECT toString(count()) AS total";
      const execute = vi.spyOn(servingStore, "executeQuery").mockImplementation(({ sql }) =>
        Promise.resolve(
          sql.startsWith(countSql)
            ? success({
                columns: [{ name: "total", type_name: "LONG", type_text: "BIGINT", position: 0 }],
                rows: [["1"]],
                totalRows: 1,
                truncated: false,
              })
            : success({
                columns: storeColumns,
                rows: [["1", "A1"]],
                totalRows: 1,
                truncated: false,
              }),
        ),
      );

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        flagged: "only",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(execute).toHaveBeenCalledTimes(2);
      for (const [query] of execute.mock.calls) {
        expect(query.sql).toContain("toString(id) IN (SELECT arrayJoin(__flagged_row_ids))");
      }
      expect(result.value[0].totalRows).toBe(1);
    });

    it("looks up a flagged page's rows once, so its count and its rows keep the same ones", async () => {
      const lookup = vi
        .spyOn(testApp.module.get(ExperimentAnnotationsRepository), "findFlaggedRowIds")
        .mockResolvedValueOnce(success(["1"]))
        .mockResolvedValueOnce(success(["1", "2"]));
      const execute = vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({
          columns: storeColumns,
          rows: [["1", "A1"]],
          totalRows: 1,
          truncated: false,
        }),
      );

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        flagged: "only",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(lookup).toHaveBeenCalledExactlyOnceWith(experimentId, "raw_data");
      expect(execute).toHaveBeenCalledTimes(2);
      for (const [query] of execute.mock.calls) {
        expect(query.sql).toContain("CAST(['1'] AS Array(String)) AS __flagged_row_ids");
      }
    });

    it("refuses a flagged read the warehouse would answer before reading any metadata: a table, or a joined table, the store lacks", async () => {
      const metadata = vi
        .spyOn(databricksPort, "getExperimentTableMetadata")
        .mockResolvedValue(failure(AppError.internal("Warehouse asleep")));
      const warehouse = vi.spyOn(databricksPort, "executeSqlQuery");

      const joinedToDevices = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        join: {
          tableName: "device",
          matchColumn: "device_id",
          primaryTimeColumn: "timestamp",
          secondaryTimeColumn: "timestamp",
          toleranceMinutes: 5,
        },
        aggregation: { groupBy: [{ column: "plot" }] },
        flagged: "only",
        source: "store",
      });
      const warehousePage = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        flagged: "exclude",
        page: 1,
        pageSize: 10,
        source: "warehouse",
      });
      const deviceTable = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "device",
        flagged: "only",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      for (const result of [joinedToDevices, warehousePage, deviceTable]) {
        assertFailure(result);
        expect(result.error.code).toBe("FLAGGED_READ_UNSUPPORTED");
      }
      expect(metadata).not.toHaveBeenCalled();
      expect(warehouse).not.toHaveBeenCalled();
    });

    it("filters a chart's read in the store by its flags, and counts it the same way", async () => {
      const execute = vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({
          columns: storeColumns,
          rows: [
            ["2", "B2"],
            ["4", "D4"],
          ],
          totalRows: 2,
          truncated: false,
        }),
      );
      vi.spyOn(servingStore, "getExperimentIds").mockResolvedValue(success([]));
      const chart = (limit: number) =>
        repository.getTableData({
          experimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          aggregation: { groupBy: [{ column: "plot" }] },
          flagged: "exclude",
          limit,
          source: "store",
        });

      const result = await chart(100);
      // A chart past its limit is counted, through the same flag filter.
      const counted = await chart(1);

      assertSuccess(result);
      assertSuccess(counted);
      const statements = execute.mock.calls.map(([query]) => query.sql);
      expect(statements).toHaveLength(3);
      for (const sql of statements) {
        expect(sql).toContain("NOT (toString(id) IN (SELECT arrayJoin(__flagged_row_ids))");
      }
    });

    it("refuses a flagged chart the warehouse would read, grouped by device and a raw x past the cap", async () => {
      const warehouse = vi.spyOn(databricksPort, "executeSqlQuery");
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable]),
      );
      const store = vi.spyOn(servingStore, "executeQuery");

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        aggregation: {
          groupBy: [{ column: "timestamp" }, { column: "device" }],
          functions: [{ column: "*", function: "count" }],
        },
        flagged: "only",
        source: "store",
      });

      assertFailure(result);
      expect(result.error.code).toBe("FLAGGED_READ_UNSUPPORTED");
      expect(warehouse).not.toHaveBeenCalled();
      expect(store).not.toHaveBeenCalled();
    });

    it("reads an aggregated and an unpaged read from the store as chart reads", async () => {
      const warehouse = vi.spyOn(databricksPort, "executeSqlQuery");
      const warehouseMetadata = vi.spyOn(databricksPort, "getExperimentTableMetadata");
      const store = vi
        .spyOn(servingStore, "executeQuery")
        .mockResolvedValue(
          success({ columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false }),
        );
      const build = vi.spyOn(servingStore, "buildExperimentQuery");
      vi.spyOn(servingStore, "getExperimentIds").mockResolvedValue(success([]));

      const aggregated = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        aggregation: { groupBy: [{ column: "plot" }] },
        source: "store",
      });
      const series = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        columns: ["plot"],
        source: "store",
      });

      assertSuccess(aggregated);
      assertSuccess(series);
      expect(warehouse).not.toHaveBeenCalled();
      expect(warehouseMetadata).not.toHaveBeenCalled();
      expect(store.mock.calls[0][0].sql).toContain("GROUP BY `plot`");
      expect(build.mock.calls.every(([params]) => params.isChartRead === true)).toBe(true);
    });

    it.each([
      ["its rows would pass the store's guard on a result", ErrorCodes.PAGE_TOO_LARGE],
      ["its statement would pass the store's query size", STORE_QUERY_TOO_LARGE],
    ])(
      "answers a flagged chart with the store's refusal where %s, since only the store reads flags",
      async (_case, code) => {
        const refusal = failure(AppError.badRequest("Too large for the store", code));
        vi.spyOn(servingStore, "executeQuery").mockResolvedValue(refusal);
        const warehouse = vi.spyOn(databricksPort, "executeSqlQuery");
        const warehouseMetadata = vi.spyOn(databricksPort, "getExperimentTableMetadata");

        const result = await repository.getTableData({
          experimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          aggregation: { groupBy: [{ column: "plot" }] },
          flagged: "exclude",
          source: "store",
        });

        assertFailure(result);
        expect(result.error.code).toBe(code);
        expect(warehouse).not.toHaveBeenCalled();
        expect(warehouseMetadata).not.toHaveBeenCalled();
      },
    );

    it("reads a chart from the warehouse when its statement would pass the store's query size", async () => {
      const store = vi.spyOn(servingStore, "executeQuery");
      vi.spyOn(servingStore, "buildExperimentQuery").mockReturnValue(
        failure(AppError.internal("Too large for the store", STORE_QUERY_TOO_LARGE)),
      );
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(
          success({ columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false }),
        );
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable]),
      );

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        aggregation: { groupBy: [{ column: "plot" }] },
        source: "store",
      });

      assertSuccess(result);
      expect(store).not.toHaveBeenCalled();
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("GROUP BY `plot`"))).toBe(true);
    });

    it("reads a chart from the warehouse when its rows would pass the store's guard on a result", async () => {
      // 100,000 values of 1,200 bytes each, over the store's 100 MiB guard on what it holds.
      await testApp.store.command({
        query: `INSERT INTO measurements (experiment_id, id, timestamp, device_name, _commit_version, _commit_timestamp) SELECT '${experimentId}', number, toDateTime64('2026-09-07 00:00:00', 6, 'UTC') + number, repeat(toString(number % 10), 1200), 1, now64(6) FROM numbers(100000)`,
      });
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(
          success({ columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: true }),
        );
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable]),
      );

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        columns: ["id", "device_name"],
        source: "store",
      });

      assertSuccess(result);
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("`device_name`"))).toBe(true);
    }, 60_000);

    it.each(["store", WAREHOUSE] satisfies ExperimentDataSource[])(
      "counts a capped running total past its cap by the rows it keeps: %s",
      async (source) => {
        const isCount = (sql: string) => /^SELECT (?:toString\(count\(\)\)|COUNT\(\*\))/.test(sql);
        const answer = (sql: string) =>
          Promise.resolve(
            success(
              isCount(sql)
                ? {
                    columns: [
                      { name: "total", type_name: "LONG", type_text: "BIGINT", position: 0 },
                    ],
                    rows: [["5"]],
                    totalRows: 1,
                    truncated: false,
                  }
                : {
                    columns: storeColumns,
                    rows: [
                      ["1", "A1"],
                      ["2", "B2"],
                    ],
                    totalRows: 2,
                    truncated: false,
                  },
            ),
          );
        vi.spyOn(servingStore, "executeQuery").mockImplementation(({ sql }) => answer(sql));
        vi.spyOn(databricksPort, "executeSqlQuery").mockImplementation((_schema, sql) =>
          answer(sql),
        );
        vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
          success([largeTable]),
        );

        const result = await repository.getTableData({
          experimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          aggregation: { functions: [{ column: "*", function: "cumsum", alias: "running" }] },
          orderBy: "id",
          limit: 1,
          source,
        });

        assertSuccess(result);
        expect(result.value[0]).toMatchObject({ totalRows: 5 });
        expect(result.value[0].data?.rows).toHaveLength(1);
      },
    );

    it("reads a chart from the warehouse when the flag sends its reads there", async () => {
      const store = vi.spyOn(servingStore, "executeQuery");
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(
          success({ columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false }),
        );
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable]),
      );

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        aggregation: { groupBy: [{ column: "plot" }] },
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(store).not.toHaveBeenCalled();
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("GROUP BY `plot`"))).toBe(true);
    });

    it("groups a raw x by device in the warehouse once the table passes the cap", async () => {
      const rows = { columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false };
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(success(rows));
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable]),
      );
      const store = vi.spyOn(servingStore, "executeQuery").mockResolvedValue(success(rows));
      vi.spyOn(servingStore, "getExperimentIds").mockResolvedValue(success([]));
      const read = (groupBy: AggregationSpec["groupBy"], limit?: number) =>
        repository.getTableData({
          experimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          aggregation: { groupBy, functions: [{ column: "*", function: "count" }] },
          limit,
          source: "store",
        });

      const pastTheCap = await read([{ column: "timestamp" }, { column: "device" }]);
      const storeCalls = store.mock.calls.length;
      const withinTheCap = await read([{ column: "timestamp" }, { column: "device" }], 1_000_000);
      const byDay = await read([{ column: "timestamp", timeBucket: "day" }, { column: "device" }]);

      assertSuccess(pastTheCap);
      assertSuccess(withinTheCap);
      assertSuccess(byDay);
      expect(storeCalls).toBe(0);
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("GROUP BY"))).toBe(true);
      expect(store.mock.calls.filter(([query]) => query.sql.includes("GROUP BY"))).toHaveLength(2);
    });

    it("groups a raw x by a matched table's device in the warehouse once the table passes the cap", async () => {
      const macroTable: ExperimentTableMetadata = {
        ...largeTable,
        identifier: "macro_1",
        tableType: "macro",
        questionsSchema: null,
      };
      vi.spyOn(servingStore, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable, macroTable]),
      );
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable, macroTable]),
      );
      const tableColumns = [
        { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
        { name: "timestamp", type_name: "TIMESTAMP", type_text: "TIMESTAMP", position: 1 },
        { name: "device_id", type_name: "STRING", type_text: "STRING", position: 2 },
        {
          name: "device",
          type_name: "STRUCT",
          type_text: WellKnownColumnTypes.DEVICE,
          position: 3,
        },
      ];
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(
          success({ columns: tableColumns, rows: [], totalRows: 0, truncated: false }),
        );
      const store = vi
        .spyOn(servingStore, "executeQuery")
        .mockResolvedValue(
          success({ columns: tableColumns, rows: [], totalRows: 0, truncated: false }),
        );
      vi.spyOn(servingStore, "getExperimentIds").mockResolvedValue(success([]));

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        join: {
          tableName: "macro_1",
          matchColumn: "device_id",
          primaryTimeColumn: "timestamp",
          secondaryTimeColumn: "timestamp",
          toleranceMinutes: 5,
        },
        aggregation: {
          groupBy: [{ column: "timestamp" }, { column: "second__device" }],
          functions: [{ column: "*", function: "count" }],
        },
        source: "store",
      });

      assertSuccess(result);
      expect(store.mock.calls.some(([query]) => query.sql.includes("GROUP BY"))).toBe(false);
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("GROUP BY"))).toBe(true);
    });

    const joinedReads: ExperimentDataSource[] = ["store", WAREHOUSE];
    const joinableColumns = [
      { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
      { name: "timestamp", type_name: "TIMESTAMP", type_text: "TIMESTAMP", position: 1 },
      { name: "device_id", type_name: "STRING", type_text: "STRING", position: 2 },
    ];
    const macroJoin = {
      tableName: "macro_1",
      matchColumn: "device_id",
      primaryTimeColumn: "timestamp",
      secondaryTimeColumn: "timestamp",
      toleranceMinutes: 5,
    };
    it.each(joinedReads)(
      "reads a paged joined table from the read's source: %s",
      async (source) => {
        const macroTable: ExperimentTableMetadata = {
          ...largeTable,
          identifier: "macro_1",
          tableType: "macro",
          questionsSchema: null,
        };
        vi.spyOn(servingStore, "getExperimentTableMetadata").mockResolvedValue(
          success([largeTable, macroTable]),
        );
        const warehouseMetadata = vi
          .spyOn(databricksPort, "getExperimentTableMetadata")
          .mockResolvedValue(success([largeTable, macroTable]));
        vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
          success({ columns: joinableColumns, rows: [], totalRows: 0, truncated: false }),
        );
        vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
          success({ columns: joinableColumns, rows: [], totalRows: 0, truncated: false }),
        );

        const result = await repository.getTableData({
          experimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          join: macroJoin,
          page: 1,
          pageSize: 10,
          source,
        });

        assertSuccess(result);
        const isStore = source === "store";
        const listed = isStore ? servingStore.getExperimentTableMetadata : warehouseMetadata;
        const skipped = isStore ? warehouseMetadata : servingStore.getExperimentTableMetadata;
        expect(listed).toHaveBeenCalled();
        expect(skipped).not.toHaveBeenCalled();
      },
    );

    it("reads a paged joined table from the warehouse when the store has not received the second", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable, { ...largeTable, identifier: "macro_1", tableType: "macro" }]),
      );
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(
          success({ columns: joinableColumns, rows: [], totalRows: 0, truncated: false }),
        );
      const store = vi.spyOn(servingStore, "executeQuery");

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        join: macroJoin,
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("joined_data"))).toBe(true);
      expect(store).not.toHaveBeenCalled();
    });

    it("lists a table's columns, joined or alone, from the warehouse when the store has not received it", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable, { ...largeTable, identifier: "upload_1", tableType: "upload" }]),
      );
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({ columns: joinableColumns, rows: [], totalRows: 0, truncated: false }),
      );
      const store = vi.spyOn(servingStore, "executeQuery");

      const joined = await repository.getTableColumns({
        experimentId,
        tableName: "raw_data",
        join: { ...macroJoin, tableName: "upload_1" },
        source: "store",
      });
      const alone = await repository.getTableColumns({
        experimentId,
        tableName: "upload_1",
        source: "store",
      });

      assertSuccess(joined);
      assertSuccess(alone);
      expect(joined.value.columns.map(({ name }) => name)).toContain("device_id");
      expect(alone.value.columns.map(({ name }) => name)).toEqual(["id", "timestamp", "device_id"]);
      expect(store).not.toHaveBeenCalled();
    });

    it("takes a join to the warehouse when the store does not hold its second table", async () => {
      const deviceTable: ExperimentTableMetadata = {
        ...largeTable,
        identifier: "device",
        rowCount: 2,
        questionsSchema: null,
      };
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable, deviceTable]),
      );
      const tableColumns = [
        { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
        { name: "timestamp", type_name: "TIMESTAMP", type_text: "TIMESTAMP", position: 1 },
        { name: "device_id", type_name: "STRING", type_text: "STRING", position: 2 },
      ];
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(
          success({ columns: tableColumns, rows: [], totalRows: 0, truncated: false }),
        );
      const store = vi.spyOn(servingStore, "executeQuery");

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        join: {
          tableName: "device",
          matchColumn: "device_id",
          primaryTimeColumn: "timestamp",
          secondaryTimeColumn: "timestamp",
          toleranceMinutes: 5,
        },
        columns: ["id"],
        source: "store",
      });

      assertSuccess(result);
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("joined_data"))).toBe(true);
      expect(store).not.toHaveBeenCalled();
    });

    it("reads a chart of a table the store has not received, or matched to one, from the warehouse", async () => {
      const upload: ExperimentTableMetadata = {
        ...largeTable,
        identifier: "upload_1",
        tableType: "upload",
        rowCount: 2,
        questionsSchema: null,
      };
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable, upload]),
      );
      const tableColumns = [
        { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
        { name: "timestamp", type_name: "TIMESTAMP", type_text: "TIMESTAMP", position: 1 },
        { name: "device_id", type_name: "STRING", type_text: "STRING", position: 2 },
      ];
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(
          success({ columns: tableColumns, rows: [], totalRows: 0, truncated: false }),
        );
      const store = vi.spyOn(servingStore, "executeQuery");

      const chart = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "upload_1",
        aggregation: { groupBy: [{ column: "id" }] },
        source: "store",
      });
      const matched = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        join: {
          tableName: "upload_1",
          matchColumn: "device_id",
          primaryTimeColumn: "timestamp",
          secondaryTimeColumn: "timestamp",
          toleranceMinutes: 5,
        },
        columns: ["id"],
        source: "store",
      });
      const page = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "upload_1",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(chart);
      assertSuccess(matched);
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("GROUP BY `id`"))).toBe(true);
      expect(warehouse.mock.calls.some(([, sql]) => sql.includes("joined_data"))).toBe(true);
      expect(store).not.toHaveBeenCalled();
      // A page lists only the tables its source holds, so it still finds none.
      assertFailure(page);
      expect(page.error.statusCode).toBe(404);
    });

    it("reads a table the store does not hold from the warehouse", async () => {
      const deviceTable: ExperimentTableMetadata = {
        ...largeTable,
        identifier: "device",
        rowCount: 2,
        questionsSchema: null,
      };
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([deviceTable]),
      );
      const warehouse = vi
        .spyOn(databricksPort, "executeSqlQuery")
        .mockResolvedValue(success({ columns: [], rows: [], totalRows: 0, truncated: false }));
      const store = vi.spyOn(servingStore, "executeQuery");

      const result = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "device",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(warehouse).toHaveBeenCalled();
      expect(store).not.toHaveBeenCalled();
    });

    it("lists Device picker labels from the store, paged as the warehouse pages them", async () => {
      const labels = ["Ambit (d2)", "Ambit (d3)", "phone (d4)"];
      vi.spyOn(servingStore, "getExperimentIds").mockResolvedValue(success(["phone"]));
      const store = vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({
          columns: [
            { name: "serial_number", type_name: "STRING", type_text: "STRING", position: 0 },
          ],
          rows: labels.map((label) => [label]),
          totalRows: labels.length,
          truncated: false,
        }),
      );
      const warehouse = vi.spyOn(databricksPort, "executeSqlQuery");

      const result = await repository.getDistinctColumnValues({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        column: "device",
        limit: 3,
        offset: 200,
        source: "store",
      });

      assertSuccess(result);
      expect(result.value).toEqual({ values: labels, truncated: false });
      expect(warehouse).not.toHaveBeenCalled();
      const sql = store.mock.calls[0][0].sql;
      expect(sql).toContain("nullif(trim(device_name), '')");
      expect(sql).toContain("SELECT DISTINCT `device.serial_number` AS serial_number");
      expect(sql).toContain(
        "ORDER BY lowerUTF8(`device.serial_number`) ASC, `device.serial_number` ASC\nLIMIT 4\nOFFSET 200",
      );
    });

    it("lists a column's distinct values from the warehouse when the store has not received its table", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(
        success([largeTable, { ...largeTable, identifier: "upload_1", tableType: "upload" }]),
      );
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [{ name: "plot", type_name: "STRING", type_text: "STRING", position: 0 }],
          rows: [["A1"], ["B2"]],
          totalRows: 2,
          truncated: false,
        }),
      );
      const store = vi.spyOn(servingStore, "executeQuery");

      const result = await repository.getDistinctColumnValues({
        experimentId,
        experiment: mockExperiment,
        tableName: "upload_1",
        column: "plot",
        limit: 3,
        source: "store",
      });

      assertSuccess(result);
      expect(result.value).toEqual({ values: ["A1", "B2"], truncated: false });
      expect(store).not.toHaveBeenCalled();
    });

    it("keeps non-device distinct reads on the store", async () => {
      const store = vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({
          columns: [{ name: "plot", type_name: "STRING", type_text: "STRING", position: 0 }],
          rows: [["A1"], ["B2"]],
          totalRows: 2,
          truncated: false,
        }),
      );
      const warehouse = vi.spyOn(databricksPort, "executeSqlQuery");
      const result = await repository.getDistinctColumnValues({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        column: "plot",
        limit: 3,
        source: "store",
      });

      assertSuccess(result);
      expect(result.value).toEqual({ values: ["A1", "B2"], truncated: false });
      expect(store).toHaveBeenCalled();
      expect(warehouse).not.toHaveBeenCalled();
    });

    describe("in an anonymized experiment", () => {
      const anonymized = { ...mockExperiment, anonymizeContributors: true };
      const contributorColumns = [
        { name: "id", type_name: "LONG", type_text: "BIGINT", position: 0 },
        {
          name: "contributor",
          type_name: "STRUCT",
          type_text: WellKnownColumnTypes.CONTRIBUTOR,
          position: 1,
        },
      ];

      it("refuses a filter on the contributor column itself, which compares real ids", async () => {
        const execute = vi
          .spyOn(servingStore, "executeQuery")
          .mockResolvedValue(
            success({ columns: contributorColumns, rows: [], totalRows: 0, truncated: false }),
          );

        const result = await repository.getTableData({
          experimentId,
          experiment: anonymized,
          tableName: "raw_data",
          filters: [{ column: "contributor", operator: "equals", value: faker.string.uuid() }],
          page: 1,
          pageSize: 10,
          source: "store",
        });

        assertFailure(result);
        expect(result.error.statusCode).toBe(400);
        // Only the lookup of the table's column types reached the store.
        expect(execute).toHaveBeenCalledTimes(1);
      });

      it("compares a contributor id filter as the pseudonym", async () => {
        const pseudo = new ContributorAnonymizerService().pseudonymFor(anonymized.id, "u1");
        const execute = vi
          .spyOn(servingStore, "executeQuery")
          .mockResolvedValue(
            success({ columns: contributorColumns, rows: [], totalRows: 0, truncated: false }),
          );

        const result = await repository.getTableData({
          experimentId,
          experiment: anonymized,
          tableName: "raw_data",
          filters: [{ column: "contributor.id", operator: "equals", value: pseudo }],
          page: 1,
          pageSize: 10,
          source: "store",
        });

        assertSuccess(result);
        const filtered = execute.mock.calls
          .map(([query]) => query.sql)
          .filter((sql) => sql.includes(pseudo));
        expect(filtered.length).toBeGreaterThan(0);
        expect(filtered.every((sql) => sql.includes("concat('Contributor-'"))).toBe(true);
      });

      it("sorts by a contributor's name in the order of its pseudonyms", async () => {
        const execute = vi
          .spyOn(servingStore, "executeQuery")
          .mockResolvedValue(
            success({ columns: contributorColumns, rows: [], totalRows: 0, truncated: false }),
          );

        const result = await repository.getTableData({
          experimentId,
          experiment: anonymized,
          tableName: "raw_data",
          orderBy: "contributor.name",
          page: 1,
          pageSize: 10,
          source: "store",
        });

        assertSuccess(result);
        const page = execute.mock.calls.map(([query]) => query.sql).at(-1) ?? "";
        expect(page).toContain("ORDER BY concat('Contributor-'");
        expect(page).not.toContain("indexOf(");
      });
    });

    it("caches each source's tables apart", async () => {
      const warehouseListing = vi
        .spyOn(databricksPort, "getExperimentTableMetadata")
        .mockResolvedValue(success([{ ...largeTable, rowCount: 5 }]));

      const fromStore = await repository.tablesMetadata(experimentId, "store");
      const fromWarehouse = await repository.tablesMetadata(experimentId, "warehouse");

      assertSuccess(fromStore);
      assertSuccess(fromWarehouse);
      expect(fromStore.value[0].rowCount).toBe(1_000_000);
      expect(fromWarehouse.value[0].rowCount).toBe(5);
      expect(warehouseListing).toHaveBeenCalledTimes(1);
    });

    it("lists the store's tables as it holds them now, and reads with the count it listed", async () => {
      const storeListing = vi
        .spyOn(servingStore, "getExperimentTableMetadata")
        .mockResolvedValueOnce(success([largeTable]))
        .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_001 }]));
      vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({ columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false }),
      );

      const cached = await repository.tablesMetadata(experimentId, "store");
      const listed = await repository.listedTablesMetadata(experimentId, "store");
      const page = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(cached);
      assertSuccess(listed);
      assertSuccess(page);
      expect(cached.value[0].rowCount).toBe(1_000_000);
      expect(listed.value[0].rowCount).toBe(1_000_001);
      expect(page.value[0].totalRows).toBe(1_000_001);
      expect(storeListing).toHaveBeenCalledTimes(2);
    });

    it("lists afresh after joining a listing that began before the change its caller saw", async () => {
      let answerPageListing: (listing: Result<ExperimentTableMetadata[]>) => void = () => undefined;
      const storeListing = vi
        .spyOn(servingStore, "getExperimentTableMetadata")
        .mockReturnValueOnce(
          new Promise((resolve) => {
            answerPageListing = resolve;
          }),
        )
        .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_001 }]));

      // A page's listing has read its count when a row arrives and a watch sees its mark move.
      const page = repository.listedTablesMetadata(experimentId, "store");
      const watch = repository.listTablesAfresh(experimentId, "store");
      answerPageListing(success([largeTable]));
      const [pageListing, watchListing] = await Promise.all([page, watch]);

      assertSuccess(pageListing);
      assertSuccess(watchListing);
      expect(pageListing.value[0].rowCount).toBe(1_000_000);
      expect(watchListing.value[0].rowCount).toBe(1_000_001);
      expect(storeListing).toHaveBeenCalledTimes(2);
    });

    it("lists once when no listing was running to join", async () => {
      const storeListing = vi
        .spyOn(servingStore, "getExperimentTableMetadata")
        .mockResolvedValue(success([largeTable]));

      const listing = await repository.listTablesAfresh(experimentId, "store");

      assertSuccess(listing);
      expect(storeListing).toHaveBeenCalledTimes(1);
    });

    it("keeps the last snapshot for page reads when a store listing fails", async () => {
      vi.spyOn(servingStore, "getExperimentTableMetadata")
        .mockResolvedValueOnce(success([largeTable]))
        .mockResolvedValue(failure(AppError.internal("store unreachable")));
      vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({ columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false }),
      );

      const listed = await repository.listedTablesMetadata(experimentId, "store");
      const failed = await repository.listedTablesMetadata(experimentId, "store");
      const page = await repository.getTableData({
        experimentId,
        experiment: mockExperiment,
        tableName: "raw_data",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(listed);
      assertFailure(failed);
      assertSuccess(page);
      expect(page.value[0].totalRows).toBe(1_000_000);
    });

    it("lists the warehouse's tables from the cached snapshot", async () => {
      const warehouseListing = vi
        .spyOn(databricksPort, "getExperimentTableMetadata")
        .mockResolvedValueOnce(success([{ ...largeTable, rowCount: 5 }]))
        .mockResolvedValue(success([{ ...largeTable, rowCount: 6 }]));

      const cached = await repository.tablesMetadata(experimentId, "warehouse");
      const listed = await repository.listedTablesMetadata(experimentId, "warehouse");

      assertSuccess(cached);
      assertSuccess(listed);
      expect(listed.value[0].rowCount).toBe(5);
      expect(warehouseListing).toHaveBeenCalledTimes(1);
    });

    describe("a read that names the version its caller holds", () => {
      const held: ExperimentTableHeldVersion = {
        identifier: "raw_data",
        totalRows: 1_000_001,
        latestRowAt: null,
        schemaRevision: "r1",
      };
      const rows = { columns: storeColumns, rows: [["1", "A1"]], totalRows: 1, truncated: false };

      let readExperimentId: string;

      function pageAt(
        versions: ExperimentTableHeldVersion[],
        source: ExperimentDataSource,
        experimentId = readExperimentId,
      ) {
        return repository.getTableData({
          experimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          page: 1,
          pageSize: 10,
          source,
          versions,
        });
      }

      /** The version of raw data an answer says it came from. */
      function answeredAt(totalRows: number) {
        return [{ ...held, totalRows, contentRevision: null }];
      }

      /** A store listing that answers after `ms`. */
      function listingAfter(ms: number, answer: Result<ExperimentTableMetadata[]>) {
        return () =>
          new Promise<Result<ExperimentTableMetadata[]>>((resolve) =>
            setTimeout(() => resolve(answer), ms),
          );
      }

      beforeEach(() => {
        readExperimentId = faker.string.uuid();
        // A task of its own, so one test's catch-ups leave the next one's budget whole.
        repository = new ExperimentDataRepository(
          databricksPort,
          testApp.module.get(CACHE_PORT),
          testApp.module.get(SCHEMA_CACHE_PORT),
          testApp.module.get(ContributorAnonymizerService),
          testApp.module.get(AnnotationMergerService),
          testApp.module.get(ExperimentDataSourceService),
          testApp.module.get(ExperimentStoreReadsService),
        );
        vi.spyOn(servingStore, "executeQuery").mockResolvedValue(success(rows));
      });

      it("lists afresh when this task's snapshot differs from it, and says what it answered from", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_001 }]));

        await repository.tablesMetadata(readExperimentId, "store");
        const page = await pageAt([held], "store");

        assertSuccess(page);
        expect(page.value[0].totalRows).toBe(1_000_001);
        expect(page.value[0].versions).toEqual(answeredAt(1_000_001));
        expect(storeListing).toHaveBeenCalledTimes(2);
      });

      it("reads from the snapshot when it holds the version", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValue(success([largeTable]));

        await repository.tablesMetadata(readExperimentId, "store");
        const page = await pageAt([{ ...held, totalRows: 1_000_000 }], "store");

        assertSuccess(page);
        expect(page.value[0].versions).toEqual(answeredAt(1_000_000));
        expect(storeListing).toHaveBeenCalledTimes(1);
      });

      it("lists afresh for a lower count too, since a reload can lower one", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockResolvedValue(success([{ ...largeTable, rowCount: 999_999 }]));

        await repository.tablesMetadata(readExperimentId, "store");
        const page = await pageAt([{ ...held, totalRows: 999_999 }], "store");

        assertSuccess(page);
        expect(page.value[0].totalRows).toBe(999_999);
        expect(storeListing).toHaveBeenCalledTimes(2);
      });

      it("lists afresh for a version the table returns to, and answers from it", async () => {
        // Adding and deleting a table's only metadata sheet brings back the revision it had.
        const atA = { ...largeTable, schemaRevision: "revision-a" };
        const atB = { ...largeTable, schemaRevision: "revision-b" };
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockResolvedValueOnce(success([atA]))
          .mockResolvedValueOnce(success([atB]))
          .mockResolvedValue(success([atA]));
        const announced = (table: ExperimentTableMetadata) => ({
          ...held,
          totalRows: table.rowCount,
          schemaRevision: table.schemaRevision,
        });

        await repository.tablesMetadata(readExperimentId, "store");
        assertSuccess(await pageAt([announced(atA)], "store"));
        assertSuccess(await pageAt([announced(atB)], "store"));
        const again = await pageAt([announced(atA)], "store");
        const snapshot = await repository.tablesMetadata(readExperimentId, "store");

        assertSuccess(again);
        assertSuccess(snapshot);
        expect(storeListing).toHaveBeenCalledTimes(4);
        expect(snapshot.value[0].schemaRevision).toBe("revision-a");
        expect(again.value[0].versions).toEqual([{ ...announced(atA), contentRevision: null }]);
      });

      it("answers from the snapshot it holds when the listing it needs fails, and says so", async () => {
        vi.spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockResolvedValue(failure(AppError.internal("store unreachable")));
        const warn = vi.spyOn(Logger.prototype, "warn");

        await repository.tablesMetadata(readExperimentId, "store");
        const page = await pageAt([held], "store");

        assertSuccess(page);
        expect(page.value[0].totalRows).toBe(1_000_000);
        expect(page.value[0].versions).toEqual(answeredAt(1_000_000));
        await vi.waitFor(() =>
          expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({ operation: "catchUp", experimentId: readExperimentId }),
          ),
        );
      });

      it("lists once on a snapshot past its fresh time, waiting for the reload the read began", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_001 }]));
        await testApp.module
          .get<Cache>(CACHE_MANAGER)
          .set(
            `experiment:table-metadata:store:${readExperimentId}`,
            { value: [largeTable], freshUntil: Date.now() - 1 },
            60_000,
          );

        const page = await pageAt([held], "store");

        assertSuccess(page);
        expect(page.value[0].totalRows).toBe(1_000_001);
        expect(storeListing).toHaveBeenCalledTimes(1);
      });

      it("lists once for reads naming versions at once, which join the running listing", async () => {
        let answerListing: (listing: Result<ExperimentTableMetadata[]>) => void = () => undefined;
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockReturnValueOnce(
            new Promise((resolve) => {
              answerListing = resolve;
            }),
          )
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_003 }]));

        await repository.tablesMetadata(readExperimentId, "store");
        const pages = Promise.all(
          [1_000_001, 1_000_001, 1_000_002, 1_000_001, 1_000_002].map((totalRows) =>
            pageAt([{ ...held, totalRows }], "store"),
          ),
        );
        await vi.waitFor(() => expect(storeListing).toHaveBeenCalledTimes(2));
        answerListing(success([{ ...largeTable, rowCount: 1_000_002 }]));
        const answered = await pages;

        expect(answered.map((page) => page.isSuccess() && page.value[0].totalRows)).toEqual(
          Array.from({ length: 5 }, () => 1_000_002),
        );
        expect(storeListing).toHaveBeenCalledTimes(2);
      });

      it("lists for at most five reads a window on one experiment, whatever versions or names they give", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValue(success([largeTable]));

        await repository.tablesMetadata(readExperimentId, "store");
        for (let index = 0; index < 30; index++) {
          assertSuccess(await pageAt([{ ...held, totalRows: index }], "store"));
          assertSuccess(await pageAt([{ ...held, identifier: `made-up-${index}` }], "store"));
        }
        const last = await pageAt([held], "store");

        assertSuccess(last);
        expect(last.value[0].versions).toEqual(answeredAt(1_000_000));
        expect(storeListing).toHaveBeenCalledTimes(1 + 5);
      });

      it("lists again once the window that spent the count has passed", async () => {
        const clock = vi.spyOn(performance, "now").mockReturnValue(1_000_000);
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValue(success([largeTable]));

        await repository.tablesMetadata(readExperimentId, "store");
        for (const totalRows of [1, 2, 3, 4, 5, 6]) {
          assertSuccess(await pageAt([{ ...held, totalRows }], "store"));
        }
        const spent = storeListing.mock.calls.length;
        clock.mockReturnValue(1_000_000 + 15_000);
        assertSuccess(await pageAt([held], "store"));

        expect(spent).toBe(1 + 5);
        expect(storeListing).toHaveBeenCalledTimes(1 + 5 + 1);
      });

      it("lists for at most thirty reads a window on a task, and no other experiment's reads refill one's count", async () => {
        const listed: string[] = [];
        vi.spyOn(servingStore, "getExperimentTableMetadata").mockImplementation((experimentId) => {
          listed.push(experimentId);
          return Promise.resolve(success([largeTable]));
        });
        const others = Array.from({ length: 40 }, () => faker.string.uuid());
        const listingsOf = (experimentId: string) =>
          listed.filter((listedId) => listedId === experimentId).length;

        for (const totalRows of [1, 2, 3, 4, 5]) {
          assertSuccess(await pageAt([{ ...held, totalRows }], "store"));
        }
        for (const other of others) {
          assertSuccess(await pageAt([held], "store", other));
        }
        assertSuccess(await pageAt([{ ...held, totalRows: 6 }], "store"));

        // Each read lists once to fill a cold snapshot, as any read does, then catches up.
        expect(listingsOf(readExperimentId)).toBe(1 + 5);
        expect(others.reduce((sum, other) => sum + listingsOf(other), 0)).toBe(40 + 25);
      });

      it("waits for a task's first listing as any read does, and lists no more once its wait is over", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockImplementation(listingAfter(2_400, success([largeTable])));

        const startedAt = performance.now();
        const page = await pageAt([held], "store");
        const tookMs = performance.now() - startedAt;

        assertSuccess(page);
        expect(page.value[0].versions).toEqual(answeredAt(1_000_000));
        expect(tookMs).toBeLessThan(2_400 + 500);
        expect(storeListing).toHaveBeenCalledTimes(1);
      });

      it("waits on a listing already running rather than starting another after its wait", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockImplementationOnce(
            listingAfter(3_000, success([{ ...largeTable, rowCount: 1_000_001 }])),
          )
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_002 }]));

        await repository.tablesMetadata(readExperimentId, "store");
        // A page's tables listing has begun on this task before the read arrives.
        const listing = repository.listedTablesMetadata(readExperimentId, "store");
        const startedAt = performance.now();
        const page = await pageAt([held], "store");
        const tookMs = performance.now() - startedAt;
        await listing;

        assertSuccess(page);
        expect(page.value[0].totalRows).toBe(1_000_000);
        expect(tookMs).toBeGreaterThanOrEqual(1_900);
        expect(tookMs).toBeLessThan(2_600);
        expect(storeListing).toHaveBeenCalledTimes(2);
      });

      it("answers from the snapshot once its listing runs long, and later reads do not wait on it", async () => {
        let failListing: () => void = () => undefined;
        vi.spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockReturnValueOnce(
            new Promise((resolve) => {
              failListing = () => resolve(failure(AppError.internal("store timed out")));
            }),
          );

        await repository.tablesMetadata(readExperimentId, "store");
        const startedAt = performance.now();
        const first = await pageAt([held], "store");
        const firstMs = performance.now() - startedAt;
        const second = await pageAt([held], "store");
        const secondMs = performance.now() - startedAt - firstMs;
        failListing();

        assertSuccess(first);
        assertSuccess(second);
        expect(first.value[0].totalRows).toBe(1_000_000);
        expect(second.value[0].totalRows).toBe(1_000_000);
        expect(firstMs).toBeGreaterThanOrEqual(1_900);
        expect(firstMs).toBeLessThan(3_000);
        expect(secondMs).toBeLessThan(500);
      });

      it("answers at once for the rest of the window after a listing ran long, though it then succeeded", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockImplementationOnce(
            listingAfter(2_500, success([{ ...largeTable, rowCount: 1_000_001 }])),
          )
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_002 }]));

        await repository.tablesMetadata(readExperimentId, "store");
        const first = await pageAt([held], "store");
        await vi.waitFor(
          async () => {
            const snapshot = await repository.tablesMetadata(readExperimentId, "store");
            expect(snapshot.isSuccess() && snapshot.value[0].rowCount).toBe(1_000_001);
          },
          { timeout: 2_000 },
        );
        const startedAt = performance.now();
        const second = await pageAt([{ ...held, totalRows: 1_000_002 }], "store");
        const secondMs = performance.now() - startedAt;

        assertSuccess(first);
        assertSuccess(second);
        expect(first.value[0].totalRows).toBe(1_000_000);
        expect(second.value[0].totalRows).toBe(1_000_001);
        expect(second.value[0].versions).toEqual(answeredAt(1_000_001));
        expect(secondMs).toBeLessThan(500);
        expect(storeListing).toHaveBeenCalledTimes(2);
      });

      it("answers at once for the rest of the window after a listing failed", async () => {
        const storeListing = vi
          .spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockImplementation(listingAfter(1_000, failure(AppError.internal("store timed out"))));

        await repository.tablesMetadata(readExperimentId, "store");
        const startedAt = performance.now();
        const first = await pageAt([held], "store");
        const firstMs = performance.now() - startedAt;
        const second = await pageAt([held], "store");
        const secondMs = performance.now() - startedAt - firstMs;

        assertSuccess(first);
        assertSuccess(second);
        expect(second.value[0].totalRows).toBe(1_000_000);
        expect(firstMs).toBeGreaterThanOrEqual(900);
        expect(secondMs).toBeLessThan(500);
        expect(storeListing).toHaveBeenCalledTimes(2);
      });

      it("reads its rows by a statement of its own once it caught up, not one begun before", async () => {
        vi.spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_001 }]));
        let answerEarlierRead: () => void = () => undefined;
        const execute = vi
          .spyOn(servingStore, "executeQuery")
          .mockReturnValueOnce(
            new Promise((resolve) => {
              answerEarlierRead = () => resolve(success(rows));
            }),
          )
          .mockResolvedValue(success(rows));

        await repository.tablesMetadata(readExperimentId, "store");
        const earlier = repository.getTableData({
          experimentId: readExperimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          page: 1,
          pageSize: 10,
          source: "store",
        });
        await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
        const caughtUp = await pageAt([held], "store");
        answerEarlierRead();
        await earlier;

        assertSuccess(caughtUp);
        expect(caughtUp.value[0].totalRows).toBe(1_000_001);
        expect(execute).toHaveBeenCalledTimes(2);
      });

      it("reads its rows by a statement begun after a listing of its version ended", async () => {
        vi.spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_001 }]));
        const rowsOf = (id: string) => ({ ...rows, rows: [[id, "A1"]] });
        let answerEarlierRead: () => void = () => undefined;
        const execute = vi
          .spyOn(servingStore, "executeQuery")
          .mockReturnValueOnce(
            new Promise((resolve) => {
              answerEarlierRead = () => resolve(success(rowsOf("before")));
            }),
          )
          .mockResolvedValue(success(rowsOf("after")));

        await repository.tablesMetadata(readExperimentId, "store");
        const earlier = pageAt([{ ...held, totalRows: 1_000_000 }], "store");
        await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
        // The page's tables listing reaches the change on this task before its read does.
        await repository.listedTablesMetadata(readExperimentId, "store");
        const current = await pageAt([held], "store");
        answerEarlierRead();
        await earlier;

        assertSuccess(current);
        expect(current.value[0].totalRows).toBe(1_000_001);
        expect(current.value[0].data?.rows).toEqual([{ id: "after", plot: "A1" }]);
        expect(execute).toHaveBeenCalledTimes(2);
      });

      it("shares a statement with a read of the same versions, and not with one naming none", async () => {
        let answerFirstRead: () => void = () => undefined;
        const execute = vi
          .spyOn(servingStore, "executeQuery")
          .mockReturnValueOnce(
            new Promise((resolve) => {
              answerFirstRead = () => resolve(success(rows));
            }),
          )
          .mockResolvedValue(success(rows));
        const current = { ...held, totalRows: 1_000_000 };

        await repository.tablesMetadata(readExperimentId, "store");
        const first = pageAt([current], "store");
        await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
        const second = pageAt([current], "store");
        const unversioned = repository.getTableData({
          experimentId: readExperimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          page: 1,
          pageSize: 10,
          source: "store",
        });
        await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
        answerFirstRead();
        const [, , plain] = await Promise.all([first, second, unversioned]);

        assertSuccess(plain);
        expect(plain.value[0].versions).toBeUndefined();
        expect(execute).toHaveBeenCalledTimes(2);
      });

      it("reads a column's values by a statement of its own once it caught up", async () => {
        vi.spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_001 }]));
        const valuesOf = (plot: string) => ({
          columns: [{ name: "plot", type_name: "STRING", type_text: "STRING", position: 0 }],
          rows: [[plot]],
          totalRows: 1,
          truncated: false,
        });
        let answerEarlierRead: () => void = () => undefined;
        const execute = vi
          .spyOn(servingStore, "executeQuery")
          .mockReturnValueOnce(
            new Promise((resolve) => {
              answerEarlierRead = () => resolve(success(valuesOf("A1")));
            }),
          )
          .mockResolvedValue(success(valuesOf("B2")));
        const valuesAt = (versions?: ExperimentTableHeldVersion[]) =>
          repository.getDistinctColumnValues({
            experimentId: readExperimentId,
            experiment: mockExperiment,
            tableName: "raw_data",
            column: "plot",
            limit: 10,
            source: "store",
            versions,
          });

        await repository.tablesMetadata(readExperimentId, "store");
        const earlier = valuesAt();
        await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
        const current = valuesAt([held]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        answerEarlierRead();
        const [values] = await Promise.all([current, earlier]);

        assertSuccess(values);
        expect(values.value.values).toEqual(["B2"]);
        expect(values.value.versions).toEqual(answeredAt(1_000_001));
        expect(execute).toHaveBeenCalledTimes(2);
      });

      it("says which version a column list came from", async () => {
        vi.spyOn(servingStore, "getExperimentTableMetadata")
          .mockResolvedValueOnce(success([largeTable]))
          .mockResolvedValue(success([{ ...largeTable, rowCount: 1_000_001 }]));

        await repository.tablesMetadata(readExperimentId, "store");
        const columns = await repository.getTableColumns({
          experimentId: readExperimentId,
          tableName: "raw_data",
          source: "store",
          versions: [held],
        });

        assertSuccess(columns);
        expect(columns.value.versions).toEqual(answeredAt(1_000_001));
      });

      it("says which versions of both tables a joined read came from", async () => {
        const macroTable: ExperimentTableMetadata = {
          ...largeTable,
          identifier: "macro_1",
          tableType: "macro",
          questionsSchema: null,
        };
        vi.spyOn(servingStore, "getExperimentTableMetadata").mockResolvedValue(
          success([largeTable, macroTable]),
        );
        vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
          success({ columns: joinableColumns, rows: [], totalRows: 0, truncated: false }),
        );
        const [current] = answeredAt(1_000_000);

        const page = await repository.getTableData({
          experimentId: readExperimentId,
          experiment: mockExperiment,
          tableName: "raw_data",
          join: macroJoin,
          page: 1,
          pageSize: 10,
          source: "store",
          versions: [current, { ...current, identifier: "macro_1" }],
        });

        assertSuccess(page);
        expect(page.value[0].versions).toEqual([current, { ...current, identifier: "macro_1" }]);
      });

      it("reads a warehouse page from its cached snapshot whatever version it names", async () => {
        const warehouseListing = vi
          .spyOn(databricksPort, "getExperimentTableMetadata")
          .mockResolvedValue(success([{ ...largeTable, rowCount: 5 }]));
        vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT ..."));
        vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(success(rows));

        await repository.tablesMetadata(readExperimentId, "warehouse");
        const page = await pageAt([held], "warehouse");

        assertSuccess(page);
        expect(page.value[0].totalRows).toBe(5);
        expect(page.value[0].versions).toBeUndefined();
        expect(warehouseListing).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe("a row's annotations", () => {
    const phoneComment = {
      id: "p1",
      rowId: "1",
      type: "comment",
      content: { text: "From the phone", flagType: null },
    };
    const table: ExperimentTableMetadata = {
      identifier: "raw_data",
      tableType: "static",
      displayName: null,
      rowCount: 1,
      latestRowAt: null,
      schemaRevision: "r1",
      macroSchema: null,
      questionsSchema: null,
      customMetadataSchema: null,
    };
    let experiment: ExperimentDto;
    let flag: AnnotationRecord;

    function column(name: string, position: number) {
      return { name, type_name: "STRING", type_text: "STRING", position };
    }

    function annotationsOf(rows: Record<string, string | null>[] | undefined): unknown[] {
      return (rows ?? []).map((row): unknown => JSON.parse(row.annotations ?? "null"));
    }

    beforeEach(async () => {
      const userId = await testApp.createTestUser({});
      const created = await testApp.createExperiment({ name: "Drought trial", userId });
      experiment = { ...mockExperiment, id: created.experiment.id };
      flag = {
        id: faker.string.uuid(),
        experimentId: experiment.id,
        tableName: "raw_data",
        rowId: "1",
        type: "flag",
        contentText: null,
        flagType: "outlier",
        createdBy: userId,
        createdAt: new Date("2026-09-01T08:00:00.000Z"),
        updatedAt: new Date("2026-09-01T08:00:00.000Z"),
      };
      const annotations = testApp.module.get(ExperimentAnnotationsRepository);
      assertSuccess(await annotations.transaction((tx) => annotations.insert(tx, [flag])));
    });

    it("reads the phone's from the warehouse's own column and later ones from Postgres", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([table]));
      vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(
        success(["id", "annotations", "payload_annotations"]),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [column("id", 0), column("annotations", 1), column("payload_annotations", 2)],
          rows: [
            [
              "1",
              JSON.stringify([phoneComment, { id: "stale lakehouse copy" }]),
              JSON.stringify([phoneComment]),
            ],
          ],
          totalRows: 1,
          truncated: false,
        }),
      );

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment,
        tableName: "raw_data",
        columns: ["id", "annotations"],
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({ columns: ["id", "annotations", "payload_annotations"] }),
      );
      expect(result.value[0].data?.columns.map(({ name }) => name)).toEqual(["id", "annotations"]);
      expect(annotationsOf(result.value[0].data?.rows)).toEqual([
        [phoneComment, expect.objectContaining({ id: flag.id, type: "flag" })],
      ]);
    });

    it("reads distinct annotations without the phone's column, which nothing merges there", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([table]));
      vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(
        success(["id", "annotations", "payload_annotations"]),
      );
      const build = vi
        .spyOn(databricksPort, "buildExperimentQuery")
        .mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [column("annotations", 0)],
          rows: [["[]"]],
          totalRows: 1,
          truncated: false,
        }),
      );

      const result = await repository.getDistinctColumnValues({
        experimentId: experiment.id,
        experiment,
        tableName: "raw_data",
        column: "annotations",
        limit: 10,
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(build).toHaveBeenCalledWith(
        expect.objectContaining({ columns: ["annotations"], distinct: true }),
      );
    });

    it("adds later ones from Postgres to a store page's", async () => {
      const servingStore = testApp.module.get<ServingStorePort>(SERVING_STORE_PORT);
      vi.spyOn(servingStore, "getExperimentTableMetadata").mockResolvedValue(success([table]));
      vi.spyOn(servingStore, "getMetadataSheets").mockResolvedValue(success([]));
      vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({
          columns: [column("id", 0), column("annotations", 1)],
          rows: [["1", JSON.stringify([phoneComment])]],
          totalRows: 1,
          truncated: false,
        }),
      );

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment,
        tableName: "raw_data",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(annotationsOf(result.value[0].data?.rows)).toEqual([
        [phoneComment, expect.objectContaining({ id: flag.id, type: "flag" })],
      ]);
    });

    it("adds later ones to a filtered store page's", async () => {
      const servingStore = testApp.module.get<ServingStorePort>(SERVING_STORE_PORT);
      vi.spyOn(servingStore, "getExperimentTableMetadata").mockResolvedValue(success([table]));
      vi.spyOn(servingStore, "getMetadataSheets").mockResolvedValue(success([]));
      const countSql = "SELECT toString(count()) AS total";
      vi.spyOn(servingStore, "executeQuery").mockImplementation(({ sql }) =>
        Promise.resolve(
          sql.startsWith(countSql)
            ? success({
                columns: [{ name: "total", type_name: "LONG", type_text: "BIGINT", position: 0 }],
                rows: [["1"]],
                totalRows: 1,
                truncated: false,
              })
            : success({
                columns: [column("id", 0), column("annotations", 1)],
                rows: [["1", JSON.stringify([phoneComment])]],
                totalRows: 1,
                truncated: false,
              }),
        ),
      );

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment,
        tableName: "raw_data",
        filters: [{ column: "id", operator: "equals", value: "1" }],
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      expect(annotationsOf(result.value[0].data?.rows)).toEqual([
        [phoneComment, expect.objectContaining({ id: flag.id, type: "flag" })],
      ]);
    });

    it("shows a pseudonym for later annotations' authors in an anonymised experiment", async () => {
      const servingStore = testApp.module.get<ServingStorePort>(SERVING_STORE_PORT);
      vi.spyOn(servingStore, "getExperimentTableMetadata").mockResolvedValue(success([table]));
      vi.spyOn(servingStore, "getMetadataSheets").mockResolvedValue(success([]));
      vi.spyOn(servingStore, "executeQuery").mockResolvedValue(
        success({
          columns: [
            column("id", 0),
            { ...column("annotations", 1), type_text: WellKnownColumnTypes.ANNOTATIONS },
          ],
          rows: [["1", "[]"]],
          totalRows: 1,
          truncated: false,
        }),
      );
      const anonymised = { ...experiment, anonymizeContributors: true };

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment: anonymised,
        tableName: "raw_data",
        page: 1,
        pageSize: 10,
        source: "store",
      });

      assertSuccess(result);
      const pseudonym = testApp.module
        .get(ContributorAnonymizerService)
        .pseudonymFor(experiment.id, flag.createdBy);
      expect(annotationsOf(result.value[0].data?.rows)).toEqual([
        [expect.objectContaining({ createdBy: pseudonym, createdByName: pseudonym })],
      ]);
    });

    /** The warehouse answering every statement of a read with these columns and rows. */
    function warehouseAnswers(columns: string[], rows: (string | null)[][], tables = [table]) {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success(tables));
      vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(success(columns));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: columns.map((name, position) => column(name, position)),
          rows,
          totalRows: rows.length,
          truncated: false,
        }),
      );
    }

    async function annotate(tableName: string): Promise<AnnotationRecord> {
      const record = { ...flag, id: faker.string.uuid(), tableName };
      const annotations = testApp.module.get(ExperimentAnnotationsRepository);
      assertSuccess(await annotations.transaction((tx) => annotations.insert(tx, [record])));
      return record;
    }

    it("keeps the warehouse's merged cell while the view has no phone column yet", async () => {
      const merged = [phoneComment, { id: "lakehouse copy" }];
      warehouseAnswers(["id", "annotations"], [["1", JSON.stringify(merged)]]);

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment,
        tableName: "raw_data",
        columns: ["id", "annotations"],
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({ columns: ["id", "annotations"] }),
      );
      expect(annotationsOf(result.value[0].data?.rows)).toEqual([merged]);
    });

    it("fills a macro table's rows from Postgres too", async () => {
      const macroTable = { ...table, identifier: "macro_123", tableType: "macro" as const };
      const onMacro = await annotate("macro_123");
      warehouseAnswers(
        ["id", "annotations", "payload_annotations"],
        [["1", JSON.stringify([phoneComment, { id: "stale" }]), JSON.stringify([phoneComment])]],
        [macroTable],
      );

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment,
        tableName: "macro_123",
        columns: ["id", "annotations"],
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(annotationsOf(result.value[0].data?.rows)).toEqual([
        [phoneComment, expect.objectContaining({ id: onMacro.id })],
      ]);
    });

    it("gives an upload table's rows their later annotations, with no phone column to ask for", async () => {
      const uploadId = faker.string.uuid();
      const uploadTable = { ...table, identifier: uploadId, tableType: "upload" as const };
      const onUpload = await annotate(uploadId);
      warehouseAnswers(["id", "annotations"], [["1", "[]"]], [uploadTable]);

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment,
        tableName: uploadId,
        columns: ["id", "annotations"],
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(databricksPort.buildExperimentQuery).toHaveBeenCalledWith(
        expect.objectContaining({ columns: ["id", "annotations"] }),
      );
      expect(annotationsOf(result.value[0].data?.rows)).toEqual([
        [expect.objectContaining({ id: onUpload.id })],
      ]);
    });

    it("leaves the annotations an aggregate groups by as the warehouse read them", async () => {
      const uploadId = faker.string.uuid();
      const uploadTable = { ...table, identifier: uploadId, tableType: "upload" as const };
      await annotate(uploadId);
      const grouped = JSON.stringify([{ id: "grouped" }]);
      warehouseAnswers(["id", "annotations"], [["1", grouped]], [uploadTable]);
      const log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment,
        tableName: uploadId,
        aggregation: { groupBy: [{ column: "id" }, { column: "annotations" }] },
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(result.value[0].data?.rows).toEqual([{ id: "1", annotations: grouped }]);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ msg: "Experiment data read", mode: "aggregation" }),
      );
    });

    it("asks Postgres nothing for an aggregate", async () => {
      const lookup = vi.spyOn(testApp.module.get(ExperimentAnnotationsRepository), "findOnRows");
      warehouseAnswers(["n"], [["1"]]);

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment,
        tableName: "raw_data",
        aggregation: { functions: [{ column: "id", function: "count" }] },
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(lookup).not.toHaveBeenCalled();
    });

    it("shows a pseudonym for later annotations' authors on a warehouse read of an anonymised experiment", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([table]));
      vi.spyOn(databricksPort, "getExperimentTableColumns").mockResolvedValue(
        success(["id", "annotations", "payload_annotations"]),
      );
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [
            column("id", 0),
            { ...column("annotations", 1), type_text: WellKnownColumnTypes.ANNOTATIONS },
            column("payload_annotations", 2),
          ],
          rows: [["1", "[]", "[]"]],
          totalRows: 1,
          truncated: false,
        }),
      );

      const result = await repository.getTableData({
        experimentId: experiment.id,
        experiment: { ...experiment, anonymizeContributors: true },
        tableName: "raw_data",
        columns: ["id", "annotations"],
        source: WAREHOUSE,
      });

      assertSuccess(result);
      const pseudonym = testApp.module
        .get(ContributorAnonymizerService)
        .pseudonymFor(experiment.id, flag.createdBy);
      expect(annotationsOf(result.value[0].data?.rows)).toEqual([
        [expect.objectContaining({ createdBy: pseudonym, createdByName: pseudonym })],
      ]);
    });

    it("leaves the phone's own column out of a table's columns", async () => {
      vi.spyOn(databricksPort, "getExperimentTableMetadata").mockResolvedValue(success([table]));
      vi.spyOn(databricksPort, "buildExperimentQuery").mockReturnValue(success("SELECT 1"));
      vi.spyOn(databricksPort, "executeSqlQuery").mockResolvedValue(
        success({
          columns: [column("id", 0), column("annotations", 1), column("payload_annotations", 2)],
          rows: [],
          totalRows: 0,
          truncated: false,
        }),
      );

      const result = await repository.getTableColumns({
        experimentId: experiment.id,
        tableName: "raw_data",
        source: WAREHOUSE,
      });

      assertSuccess(result);
      expect(result.value.columns.map(({ name }) => name)).toEqual(["id", "annotations"]);
    });
  });
});
