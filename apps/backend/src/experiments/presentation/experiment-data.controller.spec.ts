import { expect } from "vitest";

import { apiKeys, eq } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { AppError, success, failure } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import { UserRepository } from "../../users/core/repositories/user.repository";
import { ExperimentDataSourceService } from "../application/services/experiment-data-source.service";
import { GetDistinctColumnValuesUseCase } from "../application/use-cases/experiment-data/get-distinct-column-values";
import { GetExperimentDataUseCase } from "../application/use-cases/experiment-data/get-experiment-data/get-experiment-data";
import { GetExperimentTableColumnsUseCase } from "../application/use-cases/experiment-data/get-experiment-table-columns";
import { GetExperimentTablesUseCase } from "../application/use-cases/experiment-data/get-experiment-tables";
import { WatchExperimentTablesUseCase } from "../application/use-cases/experiment-data/watch-experiment-tables";
import type {
  ExperimentTableMetadata,
  ExperimentTablesChange,
} from "../core/models/experiment-data.model";
import { ExperimentDataRepository } from "../core/repositories/experiment-data.repository";

/* eslint-disable @typescript-eslint/unbound-method */

const RAW_LISTED: ExperimentTableMetadata = {
  identifier: "raw_data",
  tableType: "static",
  displayName: null,
  rowCount: 3,
  latestRowAt: null,
  schemaRevision: null,
};

describe("ExperimentDataController", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let readableExperimentId: string;
  let getExperimentDataUseCase: GetExperimentDataUseCase;
  let getExperimentTablesUseCase: GetExperimentTablesUseCase;
  let getDistinctColumnValuesUseCase: GetDistinctColumnValuesUseCase;
  let getExperimentTableColumnsUseCase: GetExperimentTableColumnsUseCase;
  let watchExperimentTablesUseCase: WatchExperimentTablesUseCase;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    const { experiment } = await testApp.createExperiment({
      name: "Readable experiment",
      userId: testUserId,
    });
    readableExperimentId = experiment.id;
    getExperimentDataUseCase = testApp.module.get(GetExperimentDataUseCase);
    getExperimentTablesUseCase = testApp.module.get(GetExperimentTablesUseCase);
    getDistinctColumnValuesUseCase = testApp.module.get(GetDistinctColumnValuesUseCase);
    getExperimentTableColumnsUseCase = testApp.module.get(GetExperimentTableColumnsUseCase);
    watchExperimentTablesUseCase = testApp.module.get(WatchExperimentTablesUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("getExperimentTables", () => {
    it("should return tables metadata successfully", async () => {
      const experimentId = readableExperimentId;
      const mockTables = [
        {
          identifier: "raw_data",
          tableType: "static" as const,
          displayName: "Raw Data",
          totalRows: 1000,
          latestRowAt: "2026-09-22T10:05:00.000Z",
          schemaRevision: null,
        },
      ];

      vi.spyOn(getExperimentTablesUseCase, "execute").mockResolvedValue(success(mockTables));

      const response = await testApp
        .get(`/api/v1/experiments/${experimentId}/tables`)
        .withAuth(testUserId)
        .expect(200);

      expect(response.body).toEqual(mockTables);
      expect(response.headers["x-data-source"]).toBe("warehouse");
      expect(getExperimentTablesUseCase.execute).toHaveBeenCalledWith(
        experimentId,
        testUserId,
        "warehouse",
      );
    });

    it("names the store in its header when the store answered", async () => {
      vi.spyOn(testApp.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
        "store",
      );
      vi.spyOn(getExperimentTablesUseCase, "execute").mockResolvedValue(success([]));

      const response = await testApp
        .get(`/api/v1/experiments/${readableExperimentId}/tables`)
        .withAuth(testUserId)
        .expect(200);

      expect(response.body).toEqual([]);
      expect(response.headers["x-data-source"]).toBe("store");
    });

    it("should map a use-case failure to its HTTP status", async () => {
      const experimentId = readableExperimentId;
      vi.spyOn(getExperimentTablesUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Experiment not found")),
      );

      await testApp
        .get(`/api/v1/experiments/${experimentId}/tables`)
        .withAuth(testUserId)
        .expect(404);
    });
  });

  describe("watchExperimentTables", () => {
    it("streams the table changes to a store reader", async () => {
      vi.spyOn(testApp.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
        "store",
      );
      const tables = [
        {
          identifier: "raw_data",
          displayName: null,
          totalRows: 3,
          latestRowAt: null,
          schemaRevision: null,
          contentRevision: null,
        },
      ];
      async function* changes(): AsyncGenerator<ExperimentTablesChange, void> {
        await Promise.resolve();
        yield { type: "changed", tables };
      }
      const execute = vi
        .spyOn(watchExperimentTablesUseCase, "execute")
        .mockReturnValue(success(changes()));

      const response = await testApp
        .get(`/api/v1/experiments/${readableExperimentId}/tables/changes`)
        .withAuth(testUserId)
        .expect(200);

      expect(response.headers["content-type"]).toContain("text/event-stream");
      expect(response.text).toContain("event: message\ndata: ");
      const sent = response.text
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line): unknown => JSON.parse(line.slice("data: ".length)));
      expect(sent).toContainEqual({ type: "changed", tables });
      expect(execute).toHaveBeenCalledWith(
        readableExperimentId,
        testUserId,
        "store",
        expect.objectContaining({ id: `session-${testUserId}` }),
        expect.any(AbortSignal),
      );
    });

    it("ends an open stream without sending once the session that opened it is revoked", async () => {
      vi.spyOn(testApp.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
        "store",
      );
      const raw: ExperimentTableMetadata = {
        identifier: "raw_data",
        tableType: "static",
        displayName: null,
        rowCount: 3,
        latestRowAt: null,
        schemaRevision: null,
      };
      const getSession = testApp.sessionLookup;
      vi.spyOn(testApp.module.get(ExperimentDataRepository), "listTablesAfresh").mockImplementation(
        () => {
          getSession.mockResolvedValue(null);
          return Promise.resolve(success([raw]));
        },
      );

      const response = await testApp
        .get(`/api/v1/experiments/${readableExperimentId}/tables/changes`)
        .withAuth(testUserId)
        .expect(200);

      expect(response.text).not.toContain("changed");
      expect(getSession).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: { disableCookieCache: true, disableRefresh: true } }),
      );
    });

    /** The path of a stream whose reader loses access during its first listing, after the guard. */
    async function streamLosingAccess() {
      vi.spyOn(testApp.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
        "store",
      );
      const owner = await testApp.createTestUser({});
      const { experiment } = await testApp.createExperiment({ name: "Shared", userId: owner });
      const grant = await testApp.addExperimentCollaborator(experiment.id, testUserId);
      vi.spyOn(testApp.module.get(ExperimentDataRepository), "listTablesAfresh").mockImplementation(
        async () => {
          await testApp.removeResourceGrant(grant.id);
          return success([RAW_LISTED]);
        },
      );
      return `/api/v1/experiments/${experiment.id}/tables/changes`;
    }

    /** The guards read the session on every request; only a recheck reads past the cookie's cache. */
    function sessionRechecksSince(reads: number) {
      return testApp.sessionLookup.mock.calls
        .slice(reads)
        .filter(([lookup]) => lookup?.query?.disableCookieCache === true);
    }

    it("rechecks a cookie stream's session and access before it sends", async () => {
      const path = await streamLosingAccess();
      const can = vi.spyOn(testApp.module.get(AuthorizationService), "can");
      const reads = testApp.sessionLookup.mock.calls.length;

      const response = await testApp.get(path).withAuth(testUserId).expect(200);

      expect(response.text).not.toContain("changed");
      expect(sessionRechecksSince(reads)).toHaveLength(1);
      expect(can).toHaveBeenCalledTimes(2);
    });

    it("rechecks an API key stream's key from its own row, never its metered session, and its access", async () => {
      const path = await streamLosingAccess();
      const key = await testApp.createApiKey(testUserId);
      const keyReads = vi.spyOn(testApp.module.get(UserRepository), "findApiKeyState");
      const can = vi.spyOn(testApp.module.get(AuthorizationService), "can");
      const reads = testApp.sessionLookup.mock.calls.length;

      const response = await testApp.get(path).withApiKey(testUserId, key).expect(200);

      expect(response.text).not.toContain("changed");
      expect(sessionRechecksSince(reads)).toHaveLength(0);
      expect(keyReads).toHaveBeenCalledWith(key.id);
      expect(can).toHaveBeenCalledTimes(2);
    });

    it("ends an API key's open stream once the key is revoked", async () => {
      vi.spyOn(testApp.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
        "store",
      );
      const key = await testApp.createApiKey(testUserId);
      vi.spyOn(testApp.module.get(ExperimentDataRepository), "listTablesAfresh").mockImplementation(
        async () => {
          await testApp.database.delete(apiKeys).where(eq(apiKeys.id, key.id));
          return success([RAW_LISTED]);
        },
      );

      const response = await testApp
        .get(`/api/v1/experiments/${readableExperimentId}/tables/changes`)
        .withApiKey(testUserId, key)
        .expect(200);

      expect(response.text).not.toContain("changed");
    });

    it("gives a warehouse reader no stream", async () => {
      await testApp
        .get(`/api/v1/experiments/${readableExperimentId}/tables/changes`)
        .withAuth(testUserId)
        .expect(404);
    });
  });

  describe("getExperimentData", () => {
    it("should return experiment data successfully", async () => {
      const experimentId = readableExperimentId;
      const mockData = [
        {
          name: "raw_data",
          catalog_name: "centrum",
          schema_name: "centrum",
          data: {
            columns: [
              { name: "id", type_name: "string", type_text: "string" },
              { name: "value", type_name: "int", type_text: "int" },
            ],
            rows: [
              { id: "1", value: "100" },
              { id: "2", value: "200" },
            ],
            totalRows: 2,
            truncated: false,
          },
          page: 1,
          pageSize: 10,
          totalRows: 2,
          totalPages: 1,
        },
      ];

      vi.spyOn(getExperimentDataUseCase, "execute").mockResolvedValue(success(mockData));

      const response = await testApp
        .get(`/api/v1/experiments/${experimentId}/data?tableName=raw_data&page=1&pageSize=10`)
        .withAuth(testUserId)
        .expect(200);

      expect(response.body).toEqual(mockData);
      expect(getExperimentDataUseCase.execute).toHaveBeenCalledWith(
        experimentId,
        testUserId,
        expect.objectContaining({ tableName: "raw_data", page: 1, pageSize: 10 }),
        "warehouse",
      );
    });

    it("should map a use-case forbidden failure to 403", async () => {
      const experimentId = readableExperimentId;
      vi.spyOn(getExperimentDataUseCase, "execute").mockResolvedValue(
        failure(AppError.forbidden("Access denied")),
      );

      await testApp
        .get(`/api/v1/experiments/${experimentId}/data?tableName=raw_data`)
        .withAuth(testUserId)
        .expect(403);
    });

    it("should map a use-case bad-request failure to 400", async () => {
      const experimentId = readableExperimentId;
      vi.spyOn(getExperimentDataUseCase, "execute").mockResolvedValue(
        failure(AppError.badRequest("Invalid experiment data request")),
      );

      await testApp
        .get(`/api/v1/experiments/${experimentId}/data?tableName=test_table`)
        .withAuth(testUserId)
        .expect(400);
    });
  });

  describe("queryExperimentData", () => {
    it("reads the body's read from the experiment in the path, from the source the flag picks", async () => {
      vi.spyOn(testApp.module.get(ExperimentDataSourceService), "sourceFor").mockResolvedValue(
        "store",
      );
      vi.spyOn(getExperimentDataUseCase, "execute").mockResolvedValue(success([]));
      const read = {
        tableName: "raw_data",
        page: 2,
        pageSize: 10,
        filters: [{ column: "plot", operator: "equals", value: "A1" }],
      };

      await testApp
        .post(`/api/v1/experiments/${readableExperimentId}/data/query`)
        .withAuth(testUserId)
        .send(read)
        .expect(200);

      expect(getExperimentDataUseCase.execute).toHaveBeenCalledWith(
        readableExperimentId,
        testUserId,
        read,
        "store",
      );
    });

    it("maps a use-case failure to its HTTP status", async () => {
      vi.spyOn(getExperimentDataUseCase, "execute").mockResolvedValue(
        failure(AppError.badRequest("Invalid experiment data request")),
      );

      await testApp
        .post(`/api/v1/experiments/${readableExperimentId}/data/query`)
        .withAuth(testUserId)
        .send({ tableName: "raw_data" })
        .expect(400);
    });
  });

  describe("getDistinctColumnValues", () => {
    it("returns distinct values on success", async () => {
      const experimentId = readableExperimentId;
      const body = { values: ["alpha", 2], truncated: false };

      vi.spyOn(getDistinctColumnValuesUseCase, "execute").mockResolvedValue(success(body));

      const response = await testApp
        .get(
          `/api/v1/experiments/${experimentId}/data/distinct?tableName=raw_data&column=site&limit=50`,
        )
        .withAuth(testUserId)
        .expect(200);

      expect(response.body).toEqual(body);
      expect(getDistinctColumnValuesUseCase.execute).toHaveBeenCalledWith(
        experimentId,
        testUserId,
        expect.objectContaining({ tableName: "raw_data", column: "site", limit: 50 }),
        "warehouse",
      );
    });

    it("maps a use-case failure to its HTTP status", async () => {
      const experimentId = readableExperimentId;
      vi.spyOn(getDistinctColumnValuesUseCase, "execute").mockResolvedValue(
        failure(AppError.forbidden("Access denied")),
      );

      await testApp
        .get(`/api/v1/experiments/${experimentId}/data/distinct?tableName=raw_data&column=site`)
        .withAuth(testUserId)
        .expect(403);
    });
  });

  describe("getExperimentTableColumns", () => {
    it("returns the columns on success", async () => {
      const experimentId = readableExperimentId;
      const body = { columns: [{ name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" }] };

      vi.spyOn(getExperimentTableColumnsUseCase, "execute").mockResolvedValue(success(body));

      const response = await testApp
        .get(`/api/v1/experiments/${experimentId}/data/columns?tableName=raw_data`)
        .withAuth(testUserId)
        .expect(200);

      expect(response.body).toEqual(body);
      expect(getExperimentTableColumnsUseCase.execute).toHaveBeenCalledWith(
        experimentId,
        testUserId,
        expect.objectContaining({ tableName: "raw_data" }),
        "warehouse",
      );
    });

    it("maps a use-case failure to its HTTP status", async () => {
      vi.spyOn(getExperimentTableColumnsUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Table 'raw_data' not found in experiment")),
      );

      await testApp
        .get(`/api/v1/experiments/${readableExperimentId}/data/columns?tableName=raw_data`)
        .withAuth(testUserId)
        .expect(404);
    });
  });

  describe("read source", () => {
    it.each([
      {
        path: "tables",
        mockUseCase: () =>
          vi
            .spyOn(getExperimentTablesUseCase, "execute")
            .mockResolvedValue(failure(AppError.notFound("No tables"))),
      },
      {
        path: "data?tableName=raw_data",
        mockUseCase: () =>
          vi
            .spyOn(getExperimentDataUseCase, "execute")
            .mockResolvedValue(failure(AppError.notFound("No data"))),
      },
      {
        path: "data/distinct?tableName=raw_data&column=site",
        mockUseCase: () =>
          vi
            .spyOn(getDistinctColumnValuesUseCase, "execute")
            .mockResolvedValue(failure(AppError.notFound("No values"))),
      },
      {
        path: "data/columns?tableName=raw_data",
        mockUseCase: () =>
          vi
            .spyOn(getExperimentTableColumnsUseCase, "execute")
            .mockResolvedValue(failure(AppError.notFound("No columns"))),
      },
    ])("reads $path from the source the store flag picks", async ({ path, mockUseCase }) => {
      const sourceFor = vi
        .spyOn(testApp.module.get(ExperimentDataSourceService), "sourceFor")
        .mockResolvedValue("store");
      const execute = mockUseCase();

      await testApp
        .get(`/api/v1/experiments/${readableExperimentId}/${path}`)
        .withAuth(testUserId)
        .expect(404);

      expect(sourceFor).toHaveBeenCalledWith(expect.objectContaining({ id: testUserId }));
      expect(execute.mock.lastCall?.at(-1)).toBe("store");
    });
  });

  describe("authorization", () => {
    it.each([
      {
        name: "get experiment tables",
        request: (experimentId: string, userId: string) =>
          testApp.get(`/api/v1/experiments/${experimentId}/tables`).withAuth(userId),
      },
      {
        name: "watch experiment tables",
        request: (experimentId: string, userId: string) =>
          testApp.get(`/api/v1/experiments/${experimentId}/tables/changes`).withAuth(userId),
      },
      {
        name: "get experiment data",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(`/api/v1/experiments/${experimentId}/data?tableName=raw_data`)
            .withAuth(userId),
      },
      {
        name: "query experiment data",
        request: (experimentId: string, userId: string) =>
          testApp
            .post(`/api/v1/experiments/${experimentId}/data/query`)
            .withAuth(userId)
            .send({ tableName: "raw_data" }),
      },
      {
        name: "get distinct column values",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(`/api/v1/experiments/${experimentId}/data/distinct?tableName=raw_data&column=site`)
            .withAuth(userId),
      },
      {
        name: "get table columns",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(`/api/v1/experiments/${experimentId}/data/columns?tableName=raw_data`)
            .withAuth(userId),
      },
    ])("requires read access to $name", async ({ request }) => {
      const unrelatedUserId = await testApp.createTestUser({});
      const canSpy = vi.spyOn(testApp.module.get(AuthorizationService), "can");

      await request(readableExperimentId, unrelatedUserId).expect(403);

      expect(canSpy).toHaveBeenCalledTimes(1);
      expect(canSpy).toHaveBeenCalledWith(unrelatedUserId, {
        resourceType: "experiment",
        resourceId: readableExperimentId,
        action: "read",
      });
    });
  });
});
