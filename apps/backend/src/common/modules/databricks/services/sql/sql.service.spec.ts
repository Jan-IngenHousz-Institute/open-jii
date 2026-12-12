import { Logger } from "@nestjs/common";
import nock from "nock";

import { TestHarness } from "../../../../../test/test-harness";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { privateRead } from "../../../../utils/private-read";
import { DatabricksAuthService } from "../auth/auth.service";
import { DatabricksSqlService } from "./sql.service";
import type { StatementParameter } from "./sql.types";

// Constants for testing
const MOCK_ACCESS_TOKEN = "mock-token";
const MOCK_EXPIRES_IN = 3600;

describe("DatabricksSqlService", () => {
  const testApp = TestHarness.App;
  const databricksHost = `${process.env.DATABRICKS_HOST}`;

  let sqlService: DatabricksSqlService;
  let authService: DatabricksAuthService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    sqlService = testApp.module.get(DatabricksSqlService);

    authService = testApp.module.get(DatabricksAuthService);
    authService.clearTokenCache();

    nock.cleanAll();
  });

  afterEach(() => {
    testApp.afterEach();
    nock.cleanAll();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("executeSqlQuery", () => {
    const schemaName = "exp_test_experiment_123";
    const sqlStatement = "SELECT * FROM test_table";

    it("should successfully execute a SQL query and return results", async () => {
      const mockTableData = {
        columns: [
          { name: "column1", type_name: "string", type_text: "string", position: 0 },
          { name: "column2", type_name: "number", type_text: "number", position: 1 },
        ],
        rows: [
          ["value1", "1"],
          ["value2", "2"],
        ],
        totalRows: 2,
        truncated: false,
      };

      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock SQL statement execution
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: { state: "SUCCEEDED" },
          manifest: {
            schema: {
              column_count: mockTableData.columns.length,
              columns: mockTableData.columns.map((col, i) => ({
                ...col,
                position: i,
              })),
            },
            total_row_count: mockTableData.totalRows,
            truncated: mockTableData.truncated,
          },
          result: {
            data_array: mockTableData.rows,
            chunk_index: 0,
            row_count: mockTableData.rows.length,
            row_offset: 0,
          },
        });

      // Execute SQL query
      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      // Assert result is success
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toEqual(mockTableData);
    });

    it("should follow the chunk links and return every row of a chunked result", async () => {
      const columns = [{ name: "id", type_name: "STRING", type_text: "STRING", position: 0 }];

      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "chunked",
          status: { state: "SUCCEEDED" },
          manifest: {
            schema: { column_count: 1, columns },
            total_row_count: 5,
            total_chunk_count: 3,
            truncated: false,
          },
          result: {
            data_array: [["1"], ["2"]],
            chunk_index: 0,
            row_count: 2,
            row_offset: 0,
            next_chunk_index: 1,
            next_chunk_internal_link:
              "/api/2.0/sql/statements/chunked/result/chunks/1?row_offset=2",
          },
        });

      const chunkCalls = nock(databricksHost)
        .matchHeader("authorization", `Bearer ${MOCK_ACCESS_TOKEN}`)
        .get("/api/2.0/sql/statements/chunked/result/chunks/1?row_offset=2")
        .reply(200, {
          data_array: [["3"], ["4"]],
          chunk_index: 1,
          row_count: 2,
          row_offset: 2,
          next_chunk_index: 2,
          next_chunk_internal_link: "/api/2.0/sql/statements/chunked/result/chunks/2?row_offset=4",
        })
        .get("/api/2.0/sql/statements/chunked/result/chunks/2?row_offset=4")
        .reply(200, {
          data_array: [["5"]],
          chunk_index: 2,
          row_count: 1,
          row_offset: 4,
        });

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertSuccess(result);
      expect(result.value.rows).toEqual([["1"], ["2"], ["3"], ["4"], ["5"]]);
      expect(result.value.totalRows).toBe(5);
      expect(chunkCalls.isDone()).toBe(true);
    });

    it("should stop reading chunks once the response deadline has passed", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "slow",
          status: { state: "SUCCEEDED" },
          manifest: {
            schema: {
              column_count: 1,
              columns: [{ name: "id", type_name: "STRING", type_text: "STRING", position: 0 }],
            },
            total_row_count: 4,
          },
          result: {
            data_array: [["1"], ["2"]],
            chunk_index: 0,
            row_count: 2,
            row_offset: 0,
            next_chunk_internal_link: "/api/2.0/sql/statements/slow/result/chunks/1?row_offset=2",
          },
        });
      const chunkCall = nock(databricksHost)
        .get("/api/2.0/sql/statements/slow/result/chunks/1?row_offset=2")
        .reply(200, { data_array: [["3"], ["4"]], chunk_index: 1, row_count: 2, row_offset: 2 });

      // The statement starts at 0 and has used 56 s of the budget by the time its chunks are read.
      const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(56_000);

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      clock.mockRestore();
      assertFailure(result);
      expect(result.error.statusCode).toBe(504);
      expect(result.error.code).toBe("WAREHOUSE_TIMEOUT");
      expect(chunkCall.isDone()).toBe(false);
    });

    it("should fail the read when a later chunk cannot be fetched", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "chunked",
          status: { state: "SUCCEEDED" },
          manifest: {
            schema: {
              column_count: 1,
              columns: [{ name: "id", type_name: "STRING", type_text: "STRING", position: 0 }],
            },
            total_row_count: 4,
          },
          result: {
            data_array: [["1"], ["2"]],
            chunk_index: 0,
            row_count: 2,
            row_offset: 0,
            next_chunk_internal_link:
              "/api/2.0/sql/statements/chunked/result/chunks/1?row_offset=2",
          },
        });

      nock(databricksHost)
        .get("/api/2.0/sql/statements/chunked/result/chunks/1?row_offset=2")
        .reply(500, { message: "chunk unavailable" });

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertFailure(result);
      expect(result.error.statusCode).toBe(500);
    });

    it("should send statement parameters with the statement", async () => {
      const parameters: StatementParameter[] = [
        { name: "row_id", value: "\\') OR 1=1 --" },
        { name: "now", value: "2026-09-25T02:00:00.000Z", type: "TIMESTAMP" },
      ];

      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      const statementCall = nock(databricksHost)
        .post(
          DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/",
          (body: { statement: string; parameters: unknown }) =>
            body.statement === "DELETE FROM t WHERE row_id = :row_id AND ts < :now" &&
            JSON.stringify(body.parameters) === JSON.stringify(parameters),
        )
        .reply(200, {
          statement_id: "mock-statement-id",
          status: { state: "SUCCEEDED" },
          manifest: { schema: { column_count: 0, columns: [] }, total_row_count: 0 },
          result: { row_count: 0 },
        });

      const result = await sqlService.executeSqlQuery(
        schemaName,
        "DELETE FROM t WHERE row_id = :row_id AND ts < :now",
        parameters,
      );

      assertSuccess(result);
      expect(statementCall.isDone()).toBe(true);
    });

    it("should ask the warehouse to cancel a statement it cannot finish within 50 s", async () => {
      const statementId = "mock-statement-id";

      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      const statementCall = nock(databricksHost)
        .post(
          DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/",
          (body: { wait_timeout: string; on_wait_timeout: string }) =>
            body.wait_timeout === "50s" && body.on_wait_timeout === "CANCEL",
        )
        .reply(200, {
          statement_id: statementId,
          status: { state: "SUCCEEDED" },
          manifest: {
            schema: {
              column_count: 1,
              columns: [{ name: "n", type_name: "LONG", type_text: "BIGINT", position: 0 }],
            },
            total_row_count: 1,
            truncated: false,
          },
          result: { data_array: [["1"]], chunk_index: 0, row_count: 1, row_offset: 0 },
        });

      const logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertSuccess(result);
      expect(statementCall.isDone()).toBe(true);
      expect(logSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: "Warehouse statement completed",
          statementId,
          rowCount: 1,
          truncated: false,
          durationMs: expect.any(Number) as number,
        }),
      );
      logSpy.mockRestore();
    });

    it("should cap the result at the inline byte limit and report the cut as truncated", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      const statementCall = nock(databricksHost)
        .post(
          DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/",
          (body: { disposition: string; byte_limit: number }) =>
            body.disposition === "INLINE" && body.byte_limit === 26_214_400,
        )
        .reply(200, {
          statement_id: "cut",
          status: { state: "SUCCEEDED" },
          manifest: {
            schema: {
              column_count: 1,
              columns: [{ name: "n", type_name: "LONG", type_text: "BIGINT", position: 0 }],
            },
            total_row_count: 1,
            truncated: true,
          },
          result: { data_array: [["1"]], chunk_index: 0, row_count: 1, row_offset: 0 },
        });

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertSuccess(result);
      expect(statementCall.isDone()).toBe(true);
      expect(result.value.truncated).toBe(true);
    });

    it("omits a private read's SQL and the statement error that quotes its filters", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });
      const statement = "SELECT * FROM trial WHERE plot = 'private-filter'";
      const request = nock(databricksHost)
        .post(
          DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/",
          (body: { statement: string; wait_timeout: string; on_wait_timeout: string }) =>
            body.statement === statement &&
            body.wait_timeout === "30s" &&
            body.on_wait_timeout === "CANCEL",
        )
        .reply(200, {
          status: { state: "FAILED", error: { message: statement, error_code: "BAD_REQUEST" } },
        });
      const debug = vi.spyOn(Logger.prototype, "debug");
      const errors = vi.spyOn(Logger.prototype, "error");

      const result = await privateRead.run({ signal: new AbortController().signal }, () =>
        sqlService.executeSqlQuery(schemaName, statement),
      );

      expect(request.isDone()).toBe(true);
      assertFailure(result);
      expect(result.error.code).toBe("INVALID_SQL_QUERY");
      expect(errors).toHaveBeenCalled();
      expect(JSON.stringify([debug.mock.calls, errors.mock.calls])).not.toContain("private-filter");
    });

    it("should handle SQL execution errors", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock SQL statement execution with failure
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: {
            state: "FAILED",
            error: {
              message: "Table test_table does not exist",
              error_code: "TABLE_NOT_FOUND",
            },
          },
        });

      const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertFailure(result);
      expect(result.error.message).toBe("The warehouse could not answer the query");
      expect(result.error.statusCode).toBe(500);
      expect(result.error.code).toBe("INTERNAL_ERROR");
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ detail: "Table test_table does not exist" }),
      );
    });

    it("should return 400 for BAD_REQUEST error from Databricks", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock SQL statement execution with BAD_REQUEST error (e.g. unresolved column)
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: {
            state: "FAILED",
            error: {
              message:
                "[UNRESOLVED_COLUMN.WITH_SUGGESTION] A column `nonexistent_col` cannot be resolved. Did you mean one of: `id`, `name`?",
              error_code: "BAD_REQUEST",
            },
          },
        });

      const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.code).toBe("INVALID_SQL_QUERY");
      expect(result.error.message).toBe("The warehouse could not run the query");
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          detail:
            "[UNRESOLVED_COLUMN.WITH_SUGGESTION] A column `nonexistent_col` cannot be resolved. Did you mean one of: `id`, `name`?",
        }),
      );
    });

    it("should return 400 for BAD_REQUEST error with table not found from Databricks", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock SQL statement execution with BAD_REQUEST error (table not found)
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: {
            state: "FAILED",
            error: {
              message:
                "[TABLE_OR_VIEW_NOT_FOUND] The table or view `nonexistent_table` cannot be found.",
              error_code: "BAD_REQUEST",
            },
          },
        });

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.code).toBe("INVALID_SQL_QUERY");
      expect(result.error.message).toBe("The warehouse could not run the query");
    });

    it("should return 400 for INVALID_PARAMETER_VALUE error from Databricks", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock SQL statement execution with INVALID_PARAMETER_VALUE error
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: {
            state: "FAILED",
            error: {
              message: "Supplied value for a parameter was invalid",
              error_code: "INVALID_PARAMETER_VALUE",
            },
          },
        });

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.code).toBe("INVALID_SQL_QUERY");
    });

    it("should return 500 for non-client error codes from Databricks", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Non-client error codes are treated as internal errors
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: {
            state: "FAILED",
            error: {
              message: "Something went wrong internally",
              error_code: "INTERNAL_ERROR",
            },
          },
        });

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.statusCode).toBe(500);
      expect(result.error.message).toBe("The warehouse could not answer the query");
    });

    it("should handle API errors during SQL execution", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock SQL statement execution with API error
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(500, { message: "Internal server error" });

      // Execute SQL query
      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      // Assert result is failure
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("The warehouse did not answer the request");
      expect(result.error.code).toBe("INTERNAL_ERROR");
    });

    it("answers a statement error without the SQL it quotes, which reaches the log", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });
      const warehouseMessage =
        "[DATATYPE_MISMATCH.BINARY_OP_DIFF_TYPES] Cannot resolve \"(device_id = 'f3a9c2d1-7b4e-4a61-9d2c-5e8f1a0b3c4d')\" == SQLSTATE: 42K09; line 1 pos 38;\n'Filter (device_id = f3a9c2d1-7b4e-4a61-9d2c-5e8f1a0b3c4d)";
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: {
            state: "FAILED",
            error: { message: warehouseMessage, error_code: "BAD_REQUEST" },
          },
        });
      const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.code).toBe("INVALID_SQL_QUERY");
      expect(result.error.message).not.toMatch(/device_id|f3a9c2d1|Filter/);
      expect(errorSpy).toHaveBeenCalledWith(expect.objectContaining({ detail: warehouseMessage }));
    });

    it("answers a network failure without the warehouse's host, which reaches the log", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .replyWithError(
          "connect ECONNREFUSED 10.20.30.40:443 (dbc-internal-1234.cloud.databricks.com)",
        );
      const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertFailure(result);
      expect(result.error.statusCode).toBe(500);
      expect(result.error.code).toBe("INTERNAL_ERROR");
      expect(result.error.message).toBe("The warehouse did not answer the request");
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: "connect ECONNREFUSED 10.20.30.40:443 (dbc-internal-1234.cloud.databricks.com)",
        }),
      );
    });

    it("should report a statement the warehouse cancelled at the deadline as a 504", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // The warehouse answers a wait_timeout cancellation with no error object.
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: { state: "CANCELED" },
        });

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertFailure(result);
      expect(result.error.statusCode).toBe(504);
      expect(result.error.code).toBe("WAREHOUSE_TIMEOUT");
    });

    it("should report a cancellation that says why as a failure, not a timeout", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: {
            state: "CANCELED",
            error: { message: "The warehouse was stopped", error_code: "CANCELLED" },
          },
        });

      const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      assertFailure(result);
      expect(result.error.statusCode).toBe(500);
      expect(result.error.message).toBe("The warehouse could not answer the query");
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ detail: "The warehouse was stopped" }),
      );
    });

    it("should handle missing manifest in SUCCEEDED response", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock SQL statement execution returning SUCCEEDED but without manifest
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: { state: "SUCCEEDED" },
        });

      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toContain("Invalid SQL statement response");
    });

    it("should handle token fetch failure", async () => {
      // Mock token request with error
      nock(databricksHost)
        .post(DatabricksAuthService.TOKEN_ENDPOINT)
        .reply(401, { error_description: "Invalid client credentials" });

      // Execute SQL query
      const result = await sqlService.executeSqlQuery(schemaName, sqlStatement);

      // Assert result is failure
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toBe("Could not sign in to the warehouse");
    });

    it("should successfully execute a SQL query with DDL statement and return results", async () => {
      const ddlSqlStatement = "CREATE TABLE test_table (column1 STRING, column2 INT)";
      const mockTableData = {
        columns: [],
        rows: [],
        totalRows: 0,
        truncated: false,
      };

      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock SQL statement execution
      nock(databricksHost)
        .post(DatabricksSqlService.SQL_STATEMENTS_ENDPOINT + "/")
        .reply(200, {
          statement_id: "mock-statement-id",
          status: { state: "SUCCEEDED" },
          manifest: {
            schema: {
              column_count: 0,
            },
            total_row_count: 0,
            truncated: false,
          },
          result: {
            data_array: 0,
            chunk_index: 0,
            row_count: 0,
            row_offset: 0,
          },
        });

      // Execute SQL query
      const result = await sqlService.executeSqlQuery(schemaName, ddlSqlStatement);

      // Assert result is success
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toEqual(mockTableData);
    });
  });
});
