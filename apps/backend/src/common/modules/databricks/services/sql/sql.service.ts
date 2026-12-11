import { HttpService } from "@nestjs/axios";
import { Injectable, Logger } from "@nestjs/common";
import { AxiosResponse, isAxiosError } from "axios";

import { getAxiosErrorMessage } from "../../../../utils/axios-error";
import { ErrorCodes } from "../../../../utils/error-codes";
import { Result, AppError, tryCatch } from "../../../../utils/fp-utils";
import { DatabricksAuthService } from "../auth/auth.service";
import { DatabricksConfigService } from "../config/config.service";
import {
  INLINE_RESULT_BYTE_LIMIT,
  ExecuteStatementRequest,
  ResultChunk,
  SchemaData,
  StatementParameter,
  StatementResponse,
} from "./sql.types";

@Injectable()
export class DatabricksSqlService {
  private readonly logger = new Logger(DatabricksSqlService.name);

  public static readonly SQL_STATEMENTS_ENDPOINT = "/api/2.0/sql/statements";

  /**
   * How long the warehouse may take before it cancels the statement itself. CloudFront and the
   * ALB drop the client at 60 s, so an answer later than this reaches nobody, and a statement
   * left running only queues ahead of the reads that follow.
   */
  private static readonly MAX_WAIT_SECONDS = 50;

  /**
   * Without a byte limit a result past the inline limit fails the statement as a BAD_REQUEST;
   * with one the warehouse returns what fits and marks it truncated.
   */
  private static readonly INLINE_BYTE_LIMIT = INLINE_RESULT_BYTE_LIMIT;

  /**
   * The edge drops the client 60 s after its request started, a little before this statement did,
   * so reading the rest of a result stops here: a later answer reaches nobody.
   */
  private static readonly READ_DEADLINE_MS = 55_000;

  /**
   * Every way a statement fails other than by its deadline, with the message the caller gets. The
   * warehouse's text can quote the statement and a network error's names the host, so both stay
   * in the log.
   */
  private static readonly FAILURES = {
    STATEMENT_REFUSED: () =>
      AppError.badRequest("The warehouse could not run the query", "INVALID_SQL_QUERY"),
    STATEMENT_FAILED: () => AppError.internal("The warehouse could not answer the query"),
    REQUEST_FAILED: () => AppError.internal("The warehouse did not answer the request"),
  };

  /**
   * Determine the appropriate AppError for a Databricks SQL statement failure.
   * Databricks returns error_code "BAD_REQUEST" or "INVALID_PARAMETER_VALUE" for
   * client errors (invalid columns, missing tables, syntax errors, bad parameters)
   * so we map those to a 400 Bad Request. Everything else becomes a 500.
   */
  private mapSqlStatementError(error: { message?: string; error_code?: string }): AppError {
    const clientErrorCodes = ["BAD_REQUEST", "INVALID_PARAMETER_VALUE"];
    const isClientError =
      error.error_code !== undefined && clientErrorCodes.includes(error.error_code);

    return this.failed(
      isClientError ? "STATEMENT_REFUSED" : "STATEMENT_FAILED",
      error.message ?? "Unknown error",
    );
  }

  private failed(kind: keyof typeof DatabricksSqlService.FAILURES, detail: string): AppError {
    this.logger.error({
      msg: "Warehouse statement failed",
      errorCode: ErrorCodes.DATABRICKS_SQL_FAILED,
      operation: "executeSqlQuery",
      detail,
    });
    return DatabricksSqlService.FAILURES[kind]();
  }

  constructor(
    private readonly httpService: HttpService,
    private readonly authService: DatabricksAuthService,
    private readonly configService: DatabricksConfigService,
  ) {}

  async executeSqlQuery(
    schemaName: string,
    sqlStatement: string,
    parameters?: StatementParameter[],
    deadlineAt?: number,
  ): Promise<Result<SchemaData>> {
    return await tryCatch(
      async () => {
        const tokenResult = await this.authService.getAccessToken();
        if (tokenResult.isFailure()) {
          throw tokenResult.error;
        }

        const token = tokenResult.value;
        this.logger.debug(`Executing SQL query in schema ${schemaName}: ${sqlStatement}`);

        const host = this.configService.getHost();
        const statementUrl = `${host}${DatabricksSqlService.SQL_STATEMENTS_ENDPOINT}/`;
        const startedAt = performance.now();
        const remainingMs = (deadlineAt ?? Infinity) - startedAt;
        const waitSeconds = Math.min(
          DatabricksSqlService.MAX_WAIT_SECONDS,
          Math.floor(remainingMs / 1000),
        );
        // Databricks requires at least 5 seconds for a synchronous statement.
        if (waitSeconds < 5) {
          throw AppError.timeout(
            "The warehouse statement could not start before the response deadline",
            "WAREHOUSE_TIMEOUT",
          );
        }
        const waitTimeout = `${waitSeconds}s`;
        const requestBody: ExecuteStatementRequest = {
          statement: sqlStatement,
          warehouse_id: this.configService.getWarehouseId(),
          schema: schemaName,
          catalog: this.configService.getCatalogName(),
          wait_timeout: waitTimeout,
          on_wait_timeout: "CANCEL",
          disposition: "INLINE",
          format: "JSON_ARRAY",
          byte_limit: DatabricksSqlService.INLINE_BYTE_LIMIT,
          parameters,
        };
        try {
          const response: AxiosResponse<StatementResponse> = await this.httpService.axiosRef.post(
            statementUrl,
            requestBody,
            {
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
              },
              timeout: Math.min(60_000, remainingMs),
            },
          );

          const statementResponse = response.data;
          const { state, error } = statementResponse.status;

          if (state === "SUCCEEDED") {
            const remainingRows = await this.fetchRemainingChunks(
              host,
              token,
              statementResponse.result?.next_chunk_internal_link,
              Math.min(startedAt + DatabricksSqlService.READ_DEADLINE_MS, deadlineAt ?? Infinity),
            );
            return this.completeStatement(statementResponse, remainingRows, startedAt);
          }
          // The deadline cancellation carries no error; any other cancellation says why.
          const isDeadlineCancel = state === "CANCELED" && error === undefined;
          if (isDeadlineCancel) {
            throw AppError.timeout(
              `The warehouse did not finish within ${waitTimeout}`,
              "WAREHOUSE_TIMEOUT",
            );
          }
          if (error) {
            throw this.mapSqlStatementError(error);
          }
          throw AppError.internal(`SQL statement execution ${state.toLowerCase()}`);
        } catch (error) {
          throw error instanceof AppError
            ? error
            : this.failed("REQUEST_FAILED", getAxiosErrorMessage(error));
        }
      },
      (error) => {
        this.logger.error({
          msg: "Failed to execute SQL query",
          errorCode: ErrorCodes.DATABRICKS_SQL_FAILED,
          operation: "executeSqlQuery",
          error,
        });
        // Preserve AppError instances (e.g. badRequest for invalid column references)
        if (error instanceof AppError) {
          return error;
        }
        return this.failed("REQUEST_FAILED", getAxiosErrorMessage(error));
      },
    );
  }

  /**
   * An INLINE result arrives in chunks and the statement response holds only the first. Each
   * chunk links to the next, and the last one has no link.
   */
  private async fetchRemainingChunks(
    host: string,
    token: string,
    firstLink: string | undefined,
    deadlineAt: number,
  ): Promise<(string | null)[][]> {
    const chunks: (string | null)[][][] = [];
    let link = firstLink;

    while (link !== undefined) {
      const remainingMs = deadlineAt - performance.now();
      const chunk = await this.fetchChunk(`${host}${link}`, token, remainingMs);
      chunks.push(chunk.data_array ?? []);
      link = chunk.next_chunk_internal_link;
    }

    return chunks.flat();
  }

  private async fetchChunk(url: string, token: string, remainingMs: number): Promise<ResultChunk> {
    const deadlineError = AppError.timeout(
      "The warehouse result could not be read before the response deadline",
      "WAREHOUSE_TIMEOUT",
    );
    if (remainingMs <= 0) {
      throw deadlineError;
    }

    try {
      const response: AxiosResponse<ResultChunk> = await this.httpService.axiosRef.get(url, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: remainingMs,
      });
      return response.data;
    } catch (error) {
      const isTimeout =
        isAxiosError(error) && (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT");
      throw isTimeout ? deadlineError : error;
    }
  }

  private completeStatement(
    response: StatementResponse,
    remainingRows: (string | null)[][],
    startedAt: number,
  ): SchemaData {
    const data = this.formatExperimentDataResponse(response, remainingRows);

    this.logger.log({
      msg: "Warehouse statement completed",
      operation: "executeSqlQuery",
      statementId: response.statement_id,
      durationMs: Math.round(performance.now() - startedAt),
      rowCount: data.totalRows,
      byteCount: response.manifest?.total_byte_count,
      chunkCount: response.manifest?.total_chunk_count,
      truncated: data.truncated,
    });

    return data;
  }

  private formatExperimentDataResponse(
    response: StatementResponse,
    remainingRows: (string | null)[][],
  ): SchemaData {
    if (!response.manifest || !response.result) {
      throw AppError.internal("Invalid SQL statement response: missing manifest or result data");
    }
    // DDL statement do not return any schema data
    if (response.manifest.schema.column_count === 0) {
      return {
        columns: [],
        rows: [],
        totalRows: 0,
        truncated: false,
      };
    }

    const columns = response.manifest.schema.columns.map((column) => ({
      name: column.name,
      type_name: column.type_name,
      type_text: column.type_text,
      position: column.position,
    }));

    const rows = (response.result.data_array ?? []).concat(remainingRows);

    return {
      columns,
      rows,
      totalRows: response.manifest.total_row_count ?? rows.length,
      truncated: response.manifest.truncated ?? false,
    };
  }
}
