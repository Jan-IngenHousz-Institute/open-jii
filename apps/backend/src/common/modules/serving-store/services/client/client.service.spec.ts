import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { once } from "events";
import { createServer } from "http";
import type { Server, ServerResponse } from "http";

import { PAGE_TOO_LARGE_MESSAGE } from "../../../../../experiments/core/models/experiment-data.model";
import { AppError, assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { privateRead } from "../../../../utils/private-read";
import { ServingStoreConfigService } from "../config/config.service";
import { ServingStoreClientService } from "./client.service";

const STATEMENT = "SELECT id FROM experiment_measurements(experiment = 'a-value-in-the-read')";

/** Answers every request as the store would, so the real client parses what the store sends. */
describe("ServingStoreClientService", () => {
  let server: Server;
  let url: string;
  let answer: { status: number; body: string; lines?: { line: string; count: number } };
  let requested: URLSearchParams;
  let client: ServingStoreClientService;
  // How much of a streamed answer the client took before the connection closed.
  let sent = 0;
  let answered: Promise<void> = Promise.resolve();

  /** Writes the lines as fast as the client reads them, until it has them all or hangs up. */
  async function streamLines(
    response: ServerResponse,
    { line, count }: { line: string; count: number },
    closed: Promise<void>,
  ) {
    sent = 0;
    for (let index = 0; index < count && !response.destroyed; index++) {
      sent += line.length;
      if (!response.write(line)) {
        await Promise.race([once(response, "drain"), closed]);
      }
    }
    response.end();
  }

  beforeAll(async () => {
    server = createServer((request, response) => {
      requested = new URL(request.url ?? "/", "http://store").searchParams;
      request.resume();
      request.on("end", () => {
        response.writeHead(answer.status, { "Content-Type": "text/plain" });
        const lines = answer.lines;
        if (lines === undefined) {
          response.end(answer.body);
          return;
        }
        answered = new Promise((resolve) => response.once("close", resolve));
        void streamLines(response, lines, answered);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("The test store has no port");
    }
    url = `http://127.0.0.1:${address.port}`;
  });

  function createClient(url: string) {
    const config = new ConfigService({
      servingStore: { url, username: "reader", password: "secret" },
    });
    return new ServingStoreClientService(new ServingStoreConfigService(config));
  }

  beforeEach(() => {
    client = createClient(url);
  });

  afterEach(async () => {
    await client.onModuleDestroy();
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("refuses a read without a store", async () => {
    const unconfigured = new ServingStoreClientService(
      new ServingStoreConfigService(new ConfigService({})),
    );

    const result = await unconfigured.query(STATEMENT);

    expect(unconfigured.isConfigured()).toBe(false);
    assertFailure(result);
    expect(result.error.code).toBe("STORE_NOT_CONFIGURED");
    expect(unconfigured.isStoreFailure(result.error)).toBe(true);
  });

  it("does not take another source's failure for its own", () => {
    const failures = [
      AppError.internal("Database operation failed", "REPOSITORY_ERROR"),
      AppError.timeout("The warehouse did not finish within 50s", "WAREHOUSE_TIMEOUT"),
      AppError.notFound("IotDevice not found"),
    ];

    expect(failures.map((error) => client.isStoreFailure(error))).toEqual([false, false, false]);
  });

  it("returns the rows", async () => {
    answer = {
      status: 200,
      body: ['["1","A1"]', '["2",null]'].map((line) => `${line}\n`).join(""),
    };

    const result = await client.query(STATEMENT);

    assertSuccess(result);
    expect(result.value).toEqual({
      rows: [
        ["1", "A1"],
        ["2", null],
      ],
    });
  });

  it("stops reading a result where the reader stops taking rows, leaving the rest unread", async () => {
    // 40 rows of 1 MiB each; the reader takes 5.
    const line = `${JSON.stringify(["x".repeat(1_048_576)])}\n`;
    answer = { status: 200, body: "", lines: { line, count: 40 } };
    let taken = 0;

    const result = await client.stream(STATEMENT, {}, () => {
      taken += 1;
      return taken < 5;
    });

    assertSuccess(result);
    expect(result.value).toEqual({ complete: false });
    expect(taken).toBe(5);
    await answered;
    expect(sent).toBeLessThan(40 * line.length);
  });

  it("reads every row of a result the reader takes whole, in order", async () => {
    answer = { status: 200, body: '["1","A1"]\n["2","B2"]\n["3",null]\n' };
    const rows: unknown[][] = [];

    const result = await client.stream(STATEMENT, {}, (row) => {
      rows.push(row);
      return true;
    });

    assertSuccess(result);
    expect(result.value).toEqual({ complete: true });
    expect(rows).toEqual([
      ["1", "A1"],
      ["2", "B2"],
      ["3", null],
    ]);
  });

  it("asks the store to refuse a result past 100 MiB, 4 times the page limit, before it sends any of it", async () => {
    answer = { status: 200, body: "" };

    await client.query(STATEMENT);

    expect(requested.get("max_result_bytes")).toBe("104857600");
    expect(requested.get("result_overflow_mode")).toBe("throw");
    expect(requested.get("wait_end_of_query")).toBe("1");
  });

  it("merges each month separately, since copies of a row never span two months", async () => {
    answer = { status: 200, body: "" };

    await client.query(STATEMENT);

    expect(requested.get("do_not_merge_across_partitions_select_final")).toBe("1");
  });

  it("reads every copy of the rows a skip index finds, so FINAL returns the newest", async () => {
    answer = { status: 200, body: "" };

    await client.query(STATEMENT);

    expect(requested.get("use_skip_indexes_if_final_exact_mode")).toBe("1");
  });

  it("allows a query of 1 MiB, which a sort by thousands of inlined ids needs", async () => {
    answer = { status: 200, body: "" };

    await client.query(STATEMENT);

    expect(requested.get("max_query_size")).toBe("1048576");
  });

  it("reads text as the nearest double, as Spark does", async () => {
    answer = { status: 200, body: "" };

    await client.query(STATEMENT);

    expect(requested.get("precise_float_parsing")).toBe("1");
  });

  it("asks the store to quote a double JSON has no number for, which it would write as null", async () => {
    answer = { status: 200, body: "" };

    await client.query(STATEMENT);

    expect(requested.get("output_format_json_quote_denormals")).toBe("1");
  });

  it("answers a result past the store's guard as a page too large", async () => {
    answer = {
      status: 500,
      body: "Code: 396. DB::Exception: Limit for result exceeded, max bytes: 100.00 MiB, current bytes: 163.38 MiB. (TOO_MANY_ROWS_OR_BYTES) (version 25.8.33.6)",
    };

    const result = await client.query(STATEMENT);

    assertFailure(result);
    expect(result.error.code).toBe("PAGE_TOO_LARGE");
    expect(client.isStoreFailure(result.error)).toBe(true);
    expect(result.error.message).toBe(PAGE_TOO_LARGE_MESSAGE);
    expect(result.error.statusCode).toBe(400);
  });

  it("keeps the failed statement out of the driver and application logs during a private read", async () => {
    answer = {
      status: 500,
      body: `Code: 47. DB::Exception: ${STATEMENT}. (UNKNOWN_IDENTIFIER) (version 25.8.33.6)`,
    };
    const reported = vi.spyOn(Logger.prototype, "error");
    const driver = vi.spyOn(console, "error");
    const result = await privateRead.run({ signal: new AbortController().signal }, () =>
      client.query(STATEMENT),
    );
    assertFailure(result);
    expect(result.error.code).toBe("SERVING_STORE_QUERY_FAILED");
    expect(reported).toHaveBeenCalledOnce();
    expect(reported.mock.calls[0][0]).not.toHaveProperty("error");
    expect(driver).not.toHaveBeenCalled();
  });

  it("preserves configuration warnings without tracing private reads when the URL enables TRACE", async () => {
    answer = { status: 200, body: '["a-private-cell"]\n' };
    const warning = vi.spyOn(Logger.prototype, "warn");
    const debug = vi.spyOn(console, "debug");
    const info = vi.spyOn(console, "info");
    await client.onModuleDestroy();
    client = createClient(`${url}?log_level=TRACE`);

    const result = await privateRead.run({}, () => client.query(STATEMENT));

    assertSuccess(result);
    expect(warning).toHaveBeenCalledWith({
      module: "Config",
      msg: '"log.level" is overridden by a URL parameter.',
    });
    expect(debug).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it("answers a failed read without its statement or the values in it", async () => {
    answer = {
      status: 404,
      body: `Code: 47. DB::Exception: Unknown expression identifier 'plot' in scope ${STATEMENT}. (UNKNOWN_IDENTIFIER) (version 25.8.33.6)`,
    };

    const reported = vi.spyOn(Logger.prototype, "error");
    const result = await client.query(STATEMENT);

    assertFailure(result);
    expect(reported).toHaveBeenCalledWith({
      module: "Connection",
      msg: "Query: HTTP request error.",
    });
    expect(result.error.code).toBe("SERVING_STORE_QUERY_FAILED");
    expect(client.isStoreFailure(result.error)).toBe(true);
    expect(result.error.statusCode).toBe(500);
    expect(result.error.message).not.toContain("a-value-in-the-read");
  });

  it("answers a sum or mean the store refused as Spark would as a bad request, without its statement", async () => {
    answer = {
      status: 500,
      body: `Code: 395. DB::Exception: Value passed to 'throwIf' function is non-zero: CAST_INVALID_INPUT: text that holds no number cannot be read as a double: while executing ${STATEMENT}. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO) (version 25.8.33.6)`,
    };

    const result = await client.query(STATEMENT);

    assertFailure(result);
    expect(result.error.code).toBe("INVALID_QUERY_INPUT");
    expect(result.error.statusCode).toBe(400);
    expect(result.error.message).not.toContain("a-value-in-the-read");
  });

  it.each([
    ["CANNOT_READ_ARRAY_FROM_TEXT", "130. DB::Exception: Cannot read array from text"],
    ["CANNOT_PARSE_INPUT_ASSERTION_FAILED", "27. DB::Exception: Cannot parse input"],
    ["CANNOT_PARSE_QUOTED_STRING", "26. DB::Exception: Cannot parse quoted string"],
    ["TYPE_MISMATCH", "53. DB::Exception: Cannot convert string to type Array(String)"],
    ["INCORRECT_DATA", "117. DB::Exception: Cannot parse JSON object here"],
  ])(
    "answers a value compared with a list, a map or a payload that the store cannot read, %s, as a bad request",
    async (type, failure) => {
      answer = {
        status: 500,
        body: `Code: ${failure}: while executing ${STATEMENT}. (${type}) (version 25.8.33.6)`,
      };

      const result = await client.query(STATEMENT);

      assertFailure(result);
      expect(result.error.code).toBe("INVALID_QUERY_INPUT");
      expect(result.error.statusCode).toBe(400);
      expect(result.error.message).not.toContain("a-value-in-the-read");
    },
  );

  it("names a read the store stopped at its time limit", async () => {
    answer = {
      status: 500,
      body: "Code: 159. DB::Exception: Timeout exceeded: elapsed 30.001 seconds, maximum: 30. (TIMEOUT_EXCEEDED) (version 25.8.33.6)",
    };

    const result = await client.query(STATEMENT);

    assertFailure(result);
    expect(result.error.code).toBe("STORE_TIMEOUT");
    expect(client.isStoreFailure(result.error)).toBe(true);
  });

  it("names a read the store refused for its memory", async () => {
    answer = {
      status: 500,
      body: "Code: 241. DB::Exception: Memory limit (for query) exceeded: would use 2.00 GiB, maximum: 2.00 GiB. (MEMORY_LIMIT_EXCEEDED) (version 25.8.33.6)",
    };

    const result = await client.query(STATEMENT);

    assertFailure(result);
    expect(result.error.code).toBe("STORE_MEMORY_LIMIT");
    expect(client.isStoreFailure(result.error)).toBe(true);
  });
});
