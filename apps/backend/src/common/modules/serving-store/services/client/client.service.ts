import { ClickHouseError, ClickHouseLogLevel, createClient } from "@clickhouse/client";
import type { ClickHouseClient, Logger as ClickHouseLogger, LogParams } from "@clickhouse/client";
import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { z } from "zod";

import {
  PAGE_BYTE_LIMIT,
  PAGE_TOO_LARGE_MESSAGE,
} from "../../../../../experiments/core/models/experiment-data.model";
import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, failure, success, tryCatch } from "../../../../utils/fp-utils";
import type { Result } from "../../../../utils/fp-utils";
import { privateRead } from "../../../../utils/private-read";
import { ServingStoreConfigService } from "../config/config.service";

export interface StoreResult {
  rows: unknown[][];
}

const zRow = z.array(z.unknown());

// Socket callbacks can outlive a read. Never forward driver args or errors, which can quote SQL.
class StoreDriverLogger implements ClickHouseLogger {
  private readonly logger = new Logger(StoreDriverLogger.name);

  trace = () => undefined;
  debug = () => undefined;
  info = () => undefined;

  warn({ module, message }: LogParams) {
    if (!privateRead.getStore()) this.logger.warn({ module, msg: message });
  }

  error({ module, message }: LogParams) {
    if (!privateRead.getStore()) this.logger.error({ module, msg: message });
  }
}

@Injectable()
export class ServingStoreClientService implements OnModuleDestroy {
  private readonly logger = new Logger(ServingStoreClientService.name);

  /** The reader may run for 30 s, so the store's own refusal ends a slow read, not the socket. */
  private static readonly REQUEST_TIMEOUT_MS = 35_000;

  /**
   * The backend refuses a page by its cells as the warehouse writes them, as the rows arrive; this
   * limit guards the store's memory, 4 times the page limit, above an empty text cell's 9 bytes
   * there against 3 as JSON text. It refuses first only for a page that shows a few fields of large
   * payloads, since each row carries its payload's whole text.
   */
  private static readonly RESULT_BYTES_GUARD = 4 * PAGE_BYTE_LIMIT;

  /**
   * A sort by contributor name, a device label and a flag filter write the experiment's ids into
   * the query, once each; the store's default 256 KiB would cap that near 5,000 ids.
   */
  private static readonly MAX_QUERY_BYTES = 1_048_576;

  private static readonly FORMAT = "JSONCompactEachRow";

  /**
   * A read's throwIf, which fails it as Spark's ANSI mode does, and the store's failures to read a
   * value compared with a list, a map or a payload as that column's type.
   */
  private static readonly REFUSED_VALUES = new Set<string | undefined>([
    "FUNCTION_THROW_IF_VALUE_IS_NON_ZERO",
    "CANNOT_READ_ARRAY_FROM_TEXT",
    "CANNOT_PARSE_INPUT_ASSERTION_FAILED",
    "CANNOT_PARSE_QUOTED_STRING",
    "TYPE_MISMATCH",
    "INCORRECT_DATA",
  ]);

  /**
   * Every failure a read can end in, under the code it carries. A read fails only through this
   * table, so the codes `isStoreFailure` knows are the codes a read produces.
   */
  private static readonly FAILURES = {
    STORE_NOT_CONFIGURED: (code: string) =>
      AppError.internal("No serving store is configured", code),
    STORE_TIMEOUT: (code: string) =>
      AppError.timeout("The store did not finish the read within 30 s", code),
    STORE_CANCELLED: (code: string) =>
      AppError.timeout("The read was cancelled once its request stopped waiting for it", code),
    STORE_MEMORY_LIMIT: (code: string) =>
      AppError.internal("The read needs more memory than the store allows one query", code),
    [ErrorCodes.PAGE_TOO_LARGE]: (code: string) =>
      AppError.badRequest(PAGE_TOO_LARGE_MESSAGE, code),
    INVALID_QUERY_INPUT: (code: string) =>
      AppError.badRequest(
        "The read compares a column with a value the store cannot read as its type, takes text that holds no number as a number, or a sum or mean passes the range of its type",
        code,
      ),
    // ClickHouse errors can quote SQL, including the ids a page sorts and filters by.
    [ErrorCodes.SERVING_STORE_QUERY_FAILED]: (code: string) =>
      AppError.internal("The serving store could not answer the read", code),
  };

  private readonly client: ClickHouseClient | null;

  constructor(configService: ServingStoreConfigService) {
    const config = configService.getConfig();
    this.client =
      config === null
        ? null
        : createClient({
            url: config.url,
            username: config.username,
            password: config.password,
            database: "store",
            log: { level: ClickHouseLogLevel.WARN, LoggerClass: StoreDriverLogger },
            request_timeout: ServingStoreClientService.REQUEST_TIMEOUT_MS,
            clickhouse_settings: {
              // It would also quote the integers inside a payload's JSON, which the warehouse
              // writes bare; reads write their integer columns as text themselves.
              output_format_json_quote_64bit_integers: 0,
              output_format_json_escape_forward_slashes: 0,
              // A NaN or infinite double, such as a Number answer of "Infinity", would come back
              // as null; quoted, it reaches the page as Spark writes it.
              output_format_json_quote_denormals: 1,
              // A payload field is projected under its own name, which may be a column's, such as
              // user_id; the column must still read as the column everywhere else in the query.
              prefer_column_name_to_alias: 1,
              // The store refuses a result past the guard before sending only when it waits for the
              // end of the query; otherwise the refusal arrives mid-stream, which the client reads
              // from 25.11.
              max_result_bytes: String(ServingStoreClientService.RESULT_BYTES_GUARD),
              result_overflow_mode: "throw",
              wait_end_of_query: 1,
              // Copies of a row always land in the same month, so FINAL can merge each month
              // separately, which is faster. The adapter spec checks each table's partition time is
              // in its sorting key, which this depends on.
              do_not_merge_across_partitions_select_final: 1,
              // A skip index alone would drop the granule holding a row's newest copy and return
              // an older one; exact mode also reads the granules that may hold the other copies.
              use_skip_indexes_if_final_exact_mode: 1,
              max_query_size: String(ServingStoreClientService.MAX_QUERY_BYTES),
              // Text read as a number, such as a Number question's answer, lands on the nearest
              // double as Spark's does; the fast parser misses it for about 1 % of decimals.
              precise_float_parsing: 1,
            },
          });
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  isStoreFailure(error: AppError): boolean {
    return Object.hasOwn(ServingStoreClientService.FAILURES, error.code);
  }

  /** The store counts the format clause the client appends to a statement against its limit. */
  fitsQuerySize(sql: string): boolean {
    const sent = `${sql.trim()} \nFORMAT ${ServingStoreClientService.FORMAT}`;
    return Buffer.byteLength(sent) <= ServingStoreClientService.MAX_QUERY_BYTES;
  }

  async query(
    sql: string,
    settings: Record<string, string> = {},
    signal?: AbortSignal,
  ): Promise<Result<StoreResult>> {
    const rows: unknown[][] = [];
    const read = await this.stream(
      sql,
      settings,
      (row) => {
        rows.push(row);
        return true;
      },
      signal,
    );
    return read.isFailure() ? read : success({ rows });
  }

  /**
   * Hands the result's rows to `take` as they arrive. Once `take` returns false the client stops
   * reading and closes the connection, so the rows the store had not sent are never held. Once
   * `signal` aborts, the store stops the read, which ends as cancelled even when its answer has
   * begun arriving, and a read asked for after that is never sent.
   */
  async stream(
    sql: string,
    settings: Record<string, string>,
    take: (row: unknown[]) => boolean,
    signal?: AbortSignal,
  ): Promise<Result<{ complete: boolean }>> {
    const deadline = privateRead.getStore()?.signal;
    if (deadline) signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const client = this.client;
    if (client === null) {
      return failure(this.failed("STORE_NOT_CONFIGURED"));
    }
    if (signal?.aborted) {
      return failure(this.failed("STORE_CANCELLED"));
    }

    // The store stops a read whose connection closes only when the read is marked read-only.
    const cancellable =
      signal === undefined
        ? settings
        : { ...settings, readonly: "2", cancel_http_readonly_queries_on_client_close: "1" };

    return tryCatch(
      async () => {
        const resultSet = await client.query({
          query: sql,
          format: ServingStoreClientService.FORMAT,
          clickhouse_settings: cancellable,
          abort_signal: signal,
        });

        // The driver stops listening to `signal` once the headers arrive, so closing the result
        // set is what stops the rest of the answer.
        const close = () => resultSet.close();
        signal?.addEventListener("abort", close);
        try {
          if (signal?.aborted) {
            close();
          }
          for await (const rows of resultSet.stream()) {
            for (const row of rows) {
              if (!take(zRow.parse(row.json()))) {
                resultSet.close();
                return { complete: false };
              }
            }
          }
          signal?.throwIfAborted();
          return { complete: true };
        } finally {
          signal?.removeEventListener("abort", close);
        }
      },
      (error) => this.failed(signal?.aborted ? "STORE_CANCELLED" : this.failureCode(error)),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.client?.close();
  }

  private failed(code: keyof typeof ServingStoreClientService.FAILURES): AppError {
    return ServingStoreClientService.FAILURES[code](code);
  }

  private failureCode(error: unknown): keyof typeof ServingStoreClientService.FAILURES {
    this.logger.error({
      msg: "Serving store query failed",
      errorCode: ErrorCodes.SERVING_STORE_QUERY_FAILED,
      operation: "query",
      ...(!privateRead.getStore() && { error }),
    });

    const isStoreTimeout = error instanceof ClickHouseError && error.type === "TIMEOUT_EXCEEDED";
    const isClientTimeout = error instanceof Error && error.message.startsWith("Timeout error");
    if (isStoreTimeout || isClientTimeout) {
      return "STORE_TIMEOUT";
    }

    const isPageTooLarge =
      error instanceof ClickHouseError && error.type === "TOO_MANY_ROWS_OR_BYTES";
    if (isPageTooLarge) {
      return ErrorCodes.PAGE_TOO_LARGE;
    }

    const isMemoryLimit =
      error instanceof ClickHouseError && error.type === "MEMORY_LIMIT_EXCEEDED";
    if (isMemoryLimit) {
      return "STORE_MEMORY_LIMIT";
    }

    const isRefusedValue =
      error instanceof ClickHouseError && ServingStoreClientService.REFUSED_VALUES.has(error.type);
    if (isRefusedValue) {
      return "INVALID_QUERY_INPUT";
    }

    return ErrorCodes.SERVING_STORE_QUERY_FAILED;
  }
}
