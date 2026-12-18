import { ForbiddenException } from "@nestjs/common";
import { z } from "zod";

import {
  zMeasurementQueryInput,
  zMeasurementColumnsInput,
  zMeasurementDistinctInput,
  zMeasurementQueryOutput,
  zMeasurementColumnsOutput,
  zMeasurementDistinctOutput,
} from "@repo/api/domains/experiment/data/bounded-measurements.schema";

import { AppError, assertSuccess, failure, success } from "../../../../common/utils/fp-utils";
import { privateRead } from "../../../../common/utils/private-read";
import { ReadAgentExperimentDataUseCase } from "./read-agent-experiment-data";

const caller = { id: crypto.randomUUID(), email: "reader@example.test" };
const id = crypto.randomUUID();
const tableName = "raw_data";
const page = { id, tableName, page: 2, pageSize: 2 };
const join = {
  tableName: "weather",
  matchColumn: "sensor",
  primaryTimeColumn: "time",
  secondaryTimeColumn: "time",
  toleranceMinutes: 5,
};
const signal = new AbortController().signal;
const column = { name: "v", type_name: "DOUBLE", type_text: "DOUBLE" };
const version = (identifier: string) => ({
  identifier,
  defaultSortColumn: identifier === tableName ? "timestamp" : "weather_time",
  schemaRevision: "s1",
  contentRevision: "c1",
  totalRows: 3,
  latestRowAt: null as string | null,
});
const answer = {
  name: tableName,
  catalog_name: "discard",
  schema_name: "internal-marker",
  page: 2,
  pageSize: 2,
  totalRows: 3,
  totalPages: 2,
  latestRowAt: null,
  data: {
    columns: [column],
    rows: [{ v: "1", phone_only: "hidden-marker" }] as Record<string, string>[],
    totalRows: 1,
    truncated: false,
  },
};

function aggregateAnswer(row: Record<string, string>) {
  return {
    ...answer,
    page: 1,
    pageSize: 1,
    totalRows: 1,
    totalPages: 1,
    data: {
      ...answer.data,
      columns: Object.keys(row).map((name) => ({ ...column, name })),
      rows: [row],
    },
  };
}

function setup() {
  const access = { decide: vi.fn(() => Promise.resolve()) };
  const source = { sourceFor: vi.fn(() => Promise.resolve("store")) };
  const tables = {
    execute: vi.fn(() => Promise.resolve(success([version(tableName), version("weather")]))),
  };
  const columns = { execute: vi.fn(() => Promise.resolve(success({ columns: [column] }))) };
  const query = { execute: vi.fn(() => Promise.resolve(success([answer]))) };
  const distinct = {
    execute: vi.fn(() => Promise.resolve(success({ values: ["one"], truncated: true }))),
  };
  const deps = [
    access,
    source,
    tables,
    columns,
    query,
    distinct,
  ] as unknown as ConstructorParameters<typeof ReadAgentExperimentDataUseCase>;
  return {
    service: new ReadAgentExperimentDataUseCase(...deps),
    access,
    source,
    tables,
    columns,
    query,
    distinct,
  };
}

describe("bounded measurements", () => {
  it("describes all inputs and outputs for discovery", () => {
    for (const input of [
      zMeasurementQueryInput,
      zMeasurementColumnsInput,
      zMeasurementDistinctInput,
    ])
      expect(z.toJSONSchema(input, { io: "input" }).type).toBe("object");
    for (const output of [
      zMeasurementQueryOutput,
      zMeasurementColumnsOutput,
      zMeasurementDistinctOutput,
    ])
      expect(z.toJSONSchema(output, { io: "output" }).type).toBe("object");
  });
  it("keeps the final page, native flags, caller and join while projecting only the declared fields", async () => {
    const { service, query, access, source, tables } = setup();
    const input = { ...page, join, flagged: "exclude" as const, columns: "v" };
    const answerResult = await service.query(input, caller, signal);
    assertSuccess(answerResult);
    const result = answerResult.value;
    expect(result).toEqual({
      name: tableName,
      page: 2,
      pageSize: 2,
      totalRows: 3,
      totalPages: 2,
      totalsSource: "separateQuery",
      nextPage: null,
      latestRowAt: null,
      data: { ...answer.data, rows: [{ v: "1" }] },
    });
    expect(access.decide).toHaveBeenCalledWith(
      caller.id,
      { resource: "experiment", action: "read" },
      id,
    );
    expect(source.sourceFor).toHaveBeenCalledWith(caller);
    expect(tables.execute).toHaveBeenCalledWith(id, caller.id, "store");
    expect(query.execute).toHaveBeenCalledWith(
      id,
      caller.id,
      {
        tableName,
        page: 2,
        pageSize: 2,
        columns: "v",
        flagged: "exclude",
        join,
        orderBy: "timestamp",
        orderDirection: "DESC",
      },
      "store",
    );
  });
  it("preserves explicit ordering on paged reads", async () => {
    const { service, query } = setup();
    await service.query({ ...page, orderBy: "v", orderDirection: "ASC" }, caller, signal);
    expect(query.execute).toHaveBeenCalledWith(
      id,
      caller.id,
      { tableName, page: 2, pageSize: 2, orderBy: "v", orderDirection: "ASC" },
      "store",
    );
  });
  it.each([
    ["v_corr_v", { functions: [{ column: "v", function: "corr", secondColumn: "v" }] }],
    ["count_count", { functions: [{ column: "*", function: "count" }] }],
    ["v_hour", { groupBy: [{ column: "v", timeBucket: "hour" }] }],
    [
      "v_bucket",
      { groupBy: [{ column: "v", widthBucket: { origin: 0, width: 1, scale: "number" } }] },
    ],
  ] as const)("accepts the native sort name %s", async (orderBy, aggregation) => {
    const { service, query } = setup();
    query.execute.mockResolvedValueOnce(success([aggregateAnswer({ [orderBy]: "1" })]));
    const answerResult = await service.query(
      {
        id,
        tableName,
        limit: 10,
        orderBy,
        aggregation: zMeasurementQueryInput.shape.aggregation.parse(aggregation),
      },
      caller,
      signal,
    );
    assertSuccess(answerResult);
    const result = answerResult.value;
    expect(query.execute).toHaveBeenCalledOnce();
    expect(result.data.rows).toEqual([{ [orderBy]: "1" }]);
  });

  it.each([
    {
      functions: [
        { column: "v", function: "min", alias: "reading" },
        { column: "v", function: "max", alias: "reading" },
      ],
    },
    {
      functions: [
        { column: "v", function: "min" },
        { column: "v", function: "max", alias: "v_min" },
      ],
    },
    { groupBy: [{ column: "v" }], functions: [{ column: "*", function: "count", alias: "v" }] },
    {
      groupBy: [{ column: "v", timeBucket: "hour" }],
      functions: [{ column: "*", function: "count", alias: "v_hour" }],
    },
  ])("rejects colliding aggregate names before reading rows: %j", async (spec) => {
    const { service, query } = setup();
    const aggregation = zMeasurementQueryInput.shape.aggregation.parse(spec);
    await expect(
      service.query({ id, tableName, limit: 1, aggregation }, caller, signal),
    ).resolves.toMatchObject({
      _tag: "failure",
      error: {
        statusCode: 400,
        message: "Aggregate output names collide. Choose a distinct alias for each output.",
      },
    });
    expect(query.execute).not.toHaveBeenCalled();
  });

  it.each(["v", undefined])(
    "rejects a window alias that overwrote a retained column (%s)",
    async (selected) => {
      const { service, source, columns, query } = setup();
      source.sourceFor.mockResolvedValue("warehouse");
      columns.execute.mockResolvedValue(
        success({ columns: [column, { ...column, name: "timestamp" }] }),
      );
      const reply = aggregateAnswer({ v: "2" });
      reply.data.columns.push(column);
      query.execute.mockResolvedValueOnce(success([reply]));
      const aggregation = {
        functions: [
          { column: "v", function: "previous" as const, orderColumn: "timestamp", alias: "v" },
        ],
      };
      await expect(
        service.query({ id, tableName, columns: selected, limit: 1, aggregation }, caller, signal),
      ).resolves.toMatchObject({
        _tag: "failure",
        error: {
          statusCode: 400,
          message: "Aggregate output names collide. Choose a distinct alias for each output.",
        },
      });
      expect(query.execute).toHaveBeenCalledOnce();
    },
  );

  it("accepts an ordinary aggregate that replaces its source column", async () => {
    const { service, query } = setup();
    query.execute.mockResolvedValueOnce(success([aggregateAnswer({ v: "2" })]));
    const aggregation = { functions: [{ column: "v", function: "avg" as const, alias: "v" }] };
    await expect(
      service.query({ id, tableName, limit: 1, aggregation }, caller, signal),
    ).resolves.toMatchObject({ _tag: "success", value: { data: { rows: [{ v: "2" }] } } });
  });

  it("rejects a count stripped as auxiliary metadata and accepts a distinct alias on retry", async () => {
    const { service, source, query } = setup();
    source.sourceFor.mockResolvedValue("warehouse");
    query.execute
      .mockResolvedValueOnce(success([aggregateAnswer({})]))
      .mockResolvedValueOnce(success([aggregateAnswer({ readings: "7" })]));
    const count = (alias: string) =>
      service.query(
        {
          id,
          tableName,
          limit: 1,
          aggregation: { functions: [{ column: "*", function: "count", alias }] },
        },
        caller,
        signal,
      );
    await expect(count("payload_annotations")).resolves.toMatchObject({
      _tag: "failure",
      error: {
        statusCode: 400,
        message:
          "An aggregate output is missing from the result. Choose a distinct alias for each output.",
      },
    });
    expect(query.execute).toHaveBeenCalledOnce();
    await expect(count("readings")).resolves.toMatchObject({
      _tag: "success",
      value: {
        data: { rows: [{ readings: "7" }], truncated: false },
      },
    });
  });

  it("requires every output, even when a group key and another metric survive", async () => {
    const { service, query } = setup();
    query.execute.mockResolvedValueOnce(success([aggregateAnswer({ v: "1", count_count: "9" })]));
    const aggregation = {
      groupBy: [{ column: "v" }],
      functions: [
        { column: "*", function: "count" as const },
        { column: "v", function: "max" as const, alias: "largest" },
      ],
    };
    await expect(
      service.query({ id, tableName, limit: 1, aggregation }, caller, signal),
    ).resolves.toMatchObject({
      _tag: "failure",
      error: {
        statusCode: 400,
        message:
          "An aggregate output is missing from the result. Choose a distinct alias for each output.",
      },
    });
  });

  it("uses a projected name only for ordering, never as a source", async () => {
    const { service, query } = setup();
    const functions = [{ column: "v", function: "avg" as const, alias: "average" }];
    const chart = { id, tableName, limit: 10, aggregation: { functions }, orderBy: "average" };
    for (const input of [
      { ...chart, orderBy: "v_avg" },
      { ...chart, columns: "average" },
      { ...chart, filters: [{ column: "average", operator: "equals" as const, value: 1 }] },
      { ...chart, aggregation: { functions, groupBy: [{ column: "average" }] } },
      {
        ...chart,
        aggregation: {
          functions: [
            { column: "v", function: "corr" as const, secondColumn: "unknown", alias: "average" },
          ],
        },
      },
    ])
      await expect(service.query(input, caller, signal)).resolves.toMatchObject({
        error: { message: "Use only listed columns." },
      });
    expect(query.execute).not.toHaveBeenCalled();
  });

  it("keeps the chart cap and reports a partial aggregate without calling it a second page", async () => {
    const { service, query } = setup();
    const input = {
      id,
      tableName,
      aggregation: { functions: [{ column: "v", function: "avg" as const, alias: "v" }] },
      limit: 1,
    };
    query.execute.mockResolvedValueOnce(
      success([
        {
          ...answer,
          page: 1,
          pageSize: 1,
          totalPages: 1,
          data: { ...answer.data, totalRows: 3, truncated: true },
        },
      ]),
    );
    const answerResult = await service.query(input, caller, signal);
    assertSuccess(answerResult);
    const result = answerResult.value;
    expect(result).toMatchObject({
      page: 1,
      totalRows: 3,
      totalPages: 1,
      data: { truncated: true, totalRows: 3 },
    });
    expect(result).not.toHaveProperty("nextPage");
    expect(result).not.toHaveProperty("totalsSource");
    expect(query.execute).toHaveBeenCalledWith(
      id,
      caller.id,
      { tableName, aggregation: input.aggregation, limit: 1 },
      "store",
    );
  });
  it("reads only listed columns and forwards the distinct limit", async () => {
    const { service, columns, distinct } = setup();
    expect((await service.columns({ id, tableName, join }, caller, signal)).unwrap()).toEqual({
      columns: [column],
    });
    expect(columns.execute).toHaveBeenCalledWith(id, caller.id, { tableName, join }, "store");
    expect(
      (await service.distinct({ id, tableName, column: "v", limit: 1 }, caller, signal)).unwrap(),
    ).toEqual({ values: ["one"], truncated: true });
    expect(distinct.execute).toHaveBeenCalledWith(
      id,
      caller.id,
      { tableName, column: "v", limit: 1 },
      "store",
    );
    await expect(
      service.distinct({ id, tableName, column: "unlisted" }, caller, signal),
    ).resolves.toMatchObject({ _tag: "failure", error: { statusCode: 400 } });
    expect(distinct.execute).toHaveBeenCalledTimes(1);
  });
  it.each(["device", "RAW_DATA", "raw_data ", "missing"])(
    "refuses an unlisted primary or secondary %s before column or data reads",
    async (name) => {
      const { service, columns, query, distinct } = setup();
      await expect(
        service.query({ ...page, tableName: name }, caller, signal),
      ).resolves.toMatchObject({ _tag: "failure", error: { statusCode: 404 } });
      await expect(
        service.query({ ...page, join: { ...join, tableName: name } }, caller, signal),
      ).resolves.toMatchObject({ _tag: "failure", error: { statusCode: 404 } });
      await expect(
        service.columns({ id, tableName, join: { ...join, tableName: name } }, caller, signal),
      ).resolves.toMatchObject({ _tag: "failure", error: { statusCode: 404 } });
      await expect(
        service.distinct({ id, tableName: name, column: "v" }, caller, signal),
      ).resolves.toMatchObject({ _tag: "failure", error: { statusCode: 404 } });
      for (const read of [columns, query, distinct]) expect(read.execute).not.toHaveBeenCalled();
    },
  );
  it("checks access before any lookup and again before returning the result", async () => {
    const { service, access, tables } = setup();
    access.decide.mockRejectedValueOnce(new ForbiddenException());
    await expect(service.query(page, caller, signal)).resolves.toMatchObject({
      _tag: "failure",
      error: { statusCode: 403 },
    });
    expect(tables.execute).not.toHaveBeenCalled();
    access.decide.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ForbiddenException());
    await expect(service.query(page, caller, signal)).resolves.toMatchObject({
      _tag: "failure",
      error: { statusCode: 403 },
    });
  });
  it("keeps a page when either table receives rows during a join", async () => {
    const { service, tables } = setup();
    tables.execute
      .mockResolvedValueOnce(success([version(tableName), version("weather")]))
      .mockResolvedValueOnce(
        success(
          ["weather", tableName].map((identifier) => ({
            ...version(identifier),
            totalRows: 4,
            latestRowAt: "2026-10-19T13:00:01Z",
            contentRevision: "c2",
          })),
        ),
      );
    await expect(service.query({ ...page, join }, caller, signal)).resolves.toMatchObject({
      _tag: "success",
      value: {
        totalRows: 3,
        data: { rows: [{ v: "1" }] },
      },
    });
  });
  it("withholds the answer when the source changes", async () => {
    const { service, source } = setup();
    source.sourceFor.mockResolvedValueOnce("store").mockResolvedValueOnce("warehouse");
    await expect(service.query(page, caller, signal)).resolves.toMatchObject({
      _tag: "failure",
      error: { statusCode: 409 },
    });
  });
  it("withholds the answer when the joined table disappears", async () => {
    const { service, tables } = setup();
    tables.execute
      .mockResolvedValueOnce(success([version(tableName), version("weather")]))
      .mockResolvedValueOnce(success([version(tableName)]));
    await expect(service.query({ ...page, join }, caller, signal)).resolves.toMatchObject({
      _tag: "failure",
      error: {
        statusCode: 404,
      },
    });
  });
  it("applies the same revision check to a plain read and allows a fresh retry", async () => {
    const { service, tables, query } = setup();
    tables.execute
      .mockResolvedValueOnce(success([version(tableName)]))
      .mockResolvedValueOnce(success([{ ...version(tableName), schemaRevision: "s2" }]));
    const read = () => service.readRows(page, () => Promise.resolve(caller), signal);
    await expect(read()).resolves.toMatchObject({ _tag: "failure", error: { statusCode: 409 } });
    expect(query.execute).toHaveBeenCalledOnce();
    await expect(read()).resolves.toMatchObject({
      _tag: "success",
      value: { rows: [{ v: "1" }], nextPage: null },
    });
    expect(query.execute).toHaveBeenCalledTimes(2);
  });
  it("keeps exact comma and space names separate from CSV and projects only the requested cells", async () => {
    const { service, query, columns } = setup();
    const name = " site,plot ";
    const exact = { ...column, name };
    columns.execute.mockResolvedValue(success({ columns: [column, exact] }));
    query.execute.mockResolvedValue(
      success([
        {
          ...answer,
          data: {
            ...answer.data,
            columns: [column, exact],
            rows: [{ [name]: "17", v: "1", phone_only: "hidden" }],
          },
        },
      ]),
    );
    await expect(
      service.readRows({ ...page, columns: [name] }, () => Promise.resolve(caller), signal),
    ).resolves.toMatchObject({
      _tag: "success",
      value: { rows: [{ [name]: "17" }], columns: [exact] },
    });
    await expect(service.query({ ...page, columns: name }, caller, signal)).resolves.toMatchObject({
      error: {
        message:
          "Use read_experiment_rows for exact column names containing commas or leading or trailing spaces.",
      },
    });
    expect(query.execute).toHaveBeenCalledOnce();
  });
  it("does not pass through provider exception details from the legacy row tool", async () => {
    const { service, query } = setup();
    query.execute.mockRejectedValueOnce(new ForbiddenException("private data"));
    await expect(
      service.readRows(page, () => Promise.resolve(caller), signal),
    ).resolves.toMatchObject({
      error: {
        message: "Could not read the experiment data. Try again later.",
      },
    });
  });
  it("uses one measurement deadline and stops before rechecking a timed-out read", async () => {
    vi.useFakeTimers();
    try {
      const { service, query, tables } = setup();
      query.execute.mockImplementationOnce(() => new Promise(() => undefined));
      const refusal = expect(service.query(page, caller, signal)).resolves.toMatchObject({
        _tag: "failure",
        error: {
          statusCode: 504,
        },
      });
      await vi.advanceTimersByTimeAsync(30_000);
      await refusal;
      expect(tables.execute).toHaveBeenCalledOnce();
      expect(query.execute).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it("discards a mixed-schema join", async () => {
    const { service, tables } = setup();
    tables.execute
      .mockResolvedValueOnce(success([version(tableName), version("weather")]))
      .mockResolvedValueOnce(
        success([version(tableName), { ...version("weather"), schemaRevision: "s2" }]),
      );
    await expect(service.query({ ...page, join }, caller, signal)).resolves.toMatchObject({
      _tag: "failure",
      error: {
        statusCode: 409,
      },
    });
  });
  it("rejects omitted bounds, ignored bounds, coerced numbers and excessive pages without fetching", async () => {
    const { service, query } = setup();
    for (const bad of [
      { id, tableName },
      { ...page, pageSize: 101 },
      { ...page, page: true },
      { ...page, limit: 2 },
      { ...page, aggregation: { groupBy: [{ column: "v" }] } },
      { id, tableName, aggregation: { groupBy: [{ column: "v" }] }, limit: 101 },
    ]) {
      await expect(service.query(bad as typeof page, caller, signal)).resolves.toMatchObject({
        _tag: "failure",
        error: {
          statusCode: 400,
        },
      });
    }
    expect(query.execute).not.toHaveBeenCalled();
  });
  it("refuses an incomplete page or oversized answer instead of clipping the result", async () => {
    const { service, query } = setup();
    query.execute.mockResolvedValueOnce(
      success([{ ...answer, data: { ...answer.data, truncated: true } }]),
    );
    await expect(service.query(page, caller, signal)).resolves.toMatchObject({
      _tag: "failure",
      error: { statusCode: 413 },
    });
    query.execute.mockResolvedValueOnce(
      success([
        { ...answer, data: { ...answer.data, rows: [{ v: "é".repeat(600000), phone_only: "" }] } },
      ]),
    );
    await expect(service.query(page, caller, signal)).resolves.toMatchObject({
      _tag: "failure",
      error: { statusCode: 413 },
    });
  });
  it("keeps native error text private and exposes only a reviewed reason", async () => {
    const { service, query } = setup();
    query.execute.mockResolvedValueOnce(failure(AppError.conflict("private operation")));
    await expect(service.query(page, caller, signal)).resolves.toMatchObject({
      _tag: "failure",
      error: {
        statusCode: 409,
        message: "The requested page changed. Read the table again.",
      },
    });
    for (const [code, status, message] of [
      ["PAGE_TOO_LARGE", 413, "Incomplete page. Request fewer rows or columns."],
      ["OTHER", 400, "Check the listed columns, filters and page size."],
    ] as const) {
      query.execute.mockResolvedValueOnce(failure(AppError.badRequest("private operation", code)));
      await expect(service.query(page, caller, signal)).resolves.toMatchObject({
        _tag: "failure",
        error: { statusCode: status, message },
      });
    }
    query.execute.mockResolvedValueOnce(
      failure(AppError.badRequest("private operation", "FLAGGED_READ_UNSUPPORTED")),
    );
    await expect(
      service.query({ ...page, flagged: "only" }, caller, signal),
    ).resolves.toMatchObject({
      _tag: "failure",
      error: { statusCode: 400, message: "Flag filtering requires the serving store." },
    });
  });
  it("returns an AppError for every malformed bounded input before access or provider work", async () => {
    const { service, access } = setup();
    for (const result of await Promise.all([
      service.query({ ...page, pageSize: 0 }, caller, signal),
      service.columns({ id, tableName: "" }, caller, signal),
      service.distinct({ id, tableName, column: "v", limit: 0 }, caller, signal),
    ])) {
      expect(result.isFailure()).toBe(true);
      expect(result.unwrap()).toBeInstanceOf(AppError);
      expect(result.unwrap()).toMatchObject({
        statusCode: 400,
        message:
          "Check the measurement input, including page and pageSize for rows or limit alone for aggregation. The maximum is 100.",
      });
    }
    expect(access.decide).not.toHaveBeenCalled();
  });
  it("propagates cancellation and stops before the next provider", async () => {
    const { service, tables, query } = setup();
    const abort = new AbortController();
    tables.execute.mockImplementationOnce(() => {
      expect(privateRead.getStore()).toBeDefined();
      abort.abort();
      return Promise.resolve(success([version(tableName)]));
    });
    await expect(service.query(page, caller, abort.signal)).resolves.toMatchObject({
      _tag: "failure",
      error: { statusCode: 499 },
    });
    expect(query.execute).not.toHaveBeenCalled();
  });
});
