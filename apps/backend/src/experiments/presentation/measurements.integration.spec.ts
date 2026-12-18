import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { NotFoundException } from "@nestjs/common";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { z } from "zod";

import {
  zExperimentDataResponse,
  zExperimentTablesMetadataList,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zListExperimentTablesToolOutput,
  zReadExperimentRowsToolOutput,
} from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import { experimentAnnotations } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { CanAccessGuard } from "../../authorization/can-access.guard";
import { MCP_PATH } from "../../common/modules/mcp/services/auth/mcp-routes";
import { OperationCatalogue } from "../../common/modules/mcp/services/catalogue/operation-catalogue";
import { operationToolName } from "../../common/modules/mcp/services/catalogue/operation-name";
import { ErrorCodes } from "../../common/utils/error-codes";
import { AppError, failure, success, assertSuccess } from "../../common/utils/fp-utils";
import { useMcpHarness, protocolEras, expectToolRefusal } from "../../test/mcp/mcp-harness";
import { ExperimentStoreReadsService } from "../application/services/experiment-store-reads.service";
import { GetExperimentDataUseCase } from "../application/use-cases/experiment-data/get-experiment-data/get-experiment-data";

const { app, tokenFor, written } = useMcpHarness();

describe.each(protocolEras)("experiment data over %s", (era) => {
  const list = TOOL_REGISTRY.list_experiment_tables.name;
  const read = TOOL_REGISTRY.read_experiment_rows.name;
  const tableName = "raw_data";
  const contributor = { name: "Synthetic Contributor", image: "https://example.com/avatar.png" };

  it("publishes bounded column, page and aggregation guidance in the serialized tools list", async () => {
    const userId = await app.createTestUser();
    const client = await connectMcpClient(app.application, { era, token: await tokenFor(userId) });
    try {
      const listing = await client.listTools();
      const tools = z
        .array(z.object({ name: z.string(), inputSchema: z.unknown() }))
        .parse(JSON.parse(JSON.stringify(listing.tools)));
      const fields = z.object({
        properties: z.record(
          z.string(),
          z.object({ type: z.string().optional(), description: z.string().optional() }),
        ),
      });
      const get = fields.parse(
        tools.find((t) => t.name === "experiments_getExperimentData")?.inputSchema,
      ).properties;
      const body = z
        .object({ properties: z.object({ body: z.object({ anyOf: z.array(fields) }) }) })
        .parse(tools.find((t) => t.name === "experiments_queryExperimentData")?.inputSchema)
        .properties.body;
      const post = Object.fromEntries(
        body.anyOf.flatMap((branch) => Object.entries(branch.properties)),
      );
      for (const props of [get, post]) {
        expect(props.columns.description).toMatch(/comma-separated/i);
        expect(props.pageSize.description).toMatch(/page.*100 rows/i);
        expect(props.limit.description).toMatch(/aggregation.*100/i);
      }
      expect(get.aggregation.type).toBe("string");
      expect(get.aggregation.description).toContain("JSON string");
      expect(post.aggregation.type).toBe("object");
      expect(post.aggregation.description).toContain("object");
      for (const field of ["columns", "orderBy"]) {
        const id = crypto.randomUUID();
        const body = { tableName, page: 1, pageSize: 5, [field]: "" };
        for (const request of [
          { name: "experiments_getExperimentData", arguments: { id, ...body } },
          { name: "experiments_queryExperimentData", arguments: { params: { id }, body } },
        ]) {
          const result = await client.callTool(request);
          expect(result.isError).toBe(true);
          expect(JSON.stringify(result.content)).toContain("BAD_REQUEST");
        }
      }
    } finally {
      await client.close();
    }
  });

  async function seed(
    visibility: "public" | "private",
    questions: Record<string, string> = {},
    tied = false,
  ) {
    const owner = await app.createTestUser(contributor);
    const {
      experiment: { id },
    } = await app.createExperiment({
      name: "Field trial",
      userId: owner,
      visibility,
      anonymizeContributors: visibility === "public",
    });
    await app.store.insert({
      table: "measurements",
      format: "JSONEachRow",
      values: Array.from({ length: 102 }, (_, index) => ({
        experiment_id: id,
        id: index + 1,
        user_id: owner,
        timestamp: `2026-10-19 13:00:00.${String(tied ? Math.floor(index / 6) : index).padStart(6, "0")}`,
        processed_timestamp: "2026-10-19 13:00:03",
        device_name: index === 0 ? "other" : "measurement-marker",
        questions_data: questions,
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2026-10-19 13:00:04",
      })),
    });
    return { id, owner };
  }

  it("keeps adjacent pages of tied timestamps in the primary table's default order", async () => {
    const { id, owner } = await seed("private", {}, true);
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    try {
      const body = { tableName, columns: "id,timestamp" };
      const sorted = await app
        .post(`/api/v1/experiments/${id}/data/query`)
        .withAuth(owner)
        .send({ ...body, page: 1, pageSize: 6, orderBy: "timestamp", orderDirection: "DESC" })
        .expect(200);
      app.afterEach();
      const rows = zExperimentDataResponse.parse(sorted.body)[0].data?.rows ?? [];
      expect(new Set(rows.map((row) => row.timestamp)).size).toBe(1);
      expect(new Set(rows.map((row) => row.id)).size).toBe(6);
      for (const page of [1, 2]) {
        const request = { ...body, page, pageSize: 3 };
        const expected = rows.slice((page - 1) * 3, page * 3);
        for (const [name, input] of [
          ["experiments.getExperimentData", { id, ...request }],
          ["experiments.queryExperimentData", { params: { id }, body: request }],
        ] as const) {
          for (const tool of [
            { name: operationToolName(name), arguments: input },
            { name: "call_operation", arguments: { name, input } },
          ]) {
            const answer = await client.callTool(tool);
            expect(answer.structuredContent).toMatchObject({
              result: { data: { rows: expected } },
            });
          }
        }
      }
    } finally {
      await client.close();
    }
  });

  function pageCalls(id: string, page: number, pageSize: number) {
    const body = { tableName, page, pageSize };
    return [
      ["experiments.getExperimentData", { id, ...body }],
      ["experiments.queryExperimentData", { params: { id }, body }],
    ] as const;
  }

  it("returns the page already read when another measurement arrives before rechecking the schema", async () => {
    const { id, owner } = await seed("private");
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    const rows = app.module.get(GetExperimentDataUseCase);
    const reading = vi.spyOn(rows, "execute").mockImplementationOnce(async (...args) => {
      reading.mockRestore();
      const result = await rows.execute(...args);
      await app.store.insert({
        table: "measurements",
        format: "JSONEachRow",
        values: [
          {
            experiment_id: id,
            id: 103,
            user_id: owner,
            timestamp: "2026-10-19 13:00:05.000000",
            processed_timestamp: "2026-10-19 13:00:06",
            device_name: "measurement-marker",
            questions_data: {},
            annotations: [],
            _commit_version: 2,
            _commit_timestamp: "2026-10-19 13:00:07",
          },
        ],
      });
      return result;
    });
    try {
      const [[name, input]] = pageCalls(id, 1, 2);
      const request = { name: operationToolName(name), arguments: input };
      const first = await client.callTool(request);
      expect(first.structuredContent).toMatchObject({ result: { totalRows: 102, nextPage: 2 } });
      const second = await client.callTool(request);
      expect(second.structuredContent).toMatchObject({ result: { totalRows: 103, nextPage: 2 } });
    } finally {
      reading.mockRestore();
      await client.close();
    }
  });

  it("follows full pages despite stale listings and stops on a short or empty page", async () => {
    const { id, owner } = await seed("private");
    const service = app.module.get(ExperimentStoreReadsService);
    const listed = await service.tablesMetadata(id);
    assertSuccess(listed);
    const metadata = vi.spyOn(service, "tablesMetadata");
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    try {
      for (const [totalRows, page, pageSize, returned, nextPage] of [
        [100, 1, 100, 100, 2],
        [300, 2, 100, 2, null],
        [102, 2, 51, 51, 3],
        [300, 3, 51, 0, null],
      ] as const) {
        metadata.mockResolvedValue(
          success(listed.value.map((table) => ({ ...table, rowCount: totalRows }))),
        );
        const expected = {
          totalRows,
          totalPages: Math.ceil(totalRows / pageSize),
          nextPage,
          totalsSource: "tableMetadata",
        };
        const rows = await client.callTool({
          name: read,
          arguments: { id, tableName, page, pageSize },
        });
        expect(rows.structuredContent).toMatchObject(expected);
        const pageRows = zReadExperimentRowsToolOutput.parse(rows.structuredContent).rows;
        expect(pageRows).toHaveLength(returned);
        for (const [name, input] of pageCalls(id, page, pageSize)) {
          for (const request of [
            { name: operationToolName(name), arguments: input },
            { name: "call_operation", arguments: { name, input } },
          ]) {
            const answer = await client.callTool(request);
            expect(answer.structuredContent).toMatchObject({
              result: {
                ...expected,
                data: { rows: pageRows, truncated: false },
              },
            });
          }
        }
      }
    } finally {
      metadata.mockRestore();
      await client.close();
    }
  });

  it("returns safe recovery for a provider page limit on both query paths", async () => {
    const { id, owner } = await seed("private");
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    const execute = vi
      .spyOn(app.module.get(GetExperimentDataUseCase), "execute")
      .mockResolvedValue(
        failure(AppError.badRequest("provider-marker", ErrorCodes.PAGE_TOO_LARGE)),
      );
    try {
      for (const [name, input] of pageCalls(id, 1, 100)) {
        const message = "Incomplete page. Request fewer rows or columns.";
        const direct = await client.callTool({ name: operationToolName(name), arguments: input });
        expect(direct.isError).toBe(true);
        const [block] = z.tuple([z.object({ text: z.string() })]).parse(direct.content);
        expect(JSON.parse(block.text)).toMatchObject({ code: "PAYLOAD_TOO_LARGE", message });
        const dotted = await client.callTool({
          name: "call_operation",
          arguments: { name, input },
        });
        expectToolRefusal(dotted, message);
        expect(JSON.stringify([direct, dotted])).not.toContain("provider-marker");
      }
    } finally {
      execute.mockRestore();
      await client.close();
    }
  });

  it("returns only reported columns for the caller's page and uses the same flags as the Data tab", async () => {
    const { id, owner } = await seed("public");
    await app.database.insert(experimentAnnotations).values({
      id: crypto.randomUUID(),
      experimentId: id,
      tableName,
      rowId: "1",
      type: "flag",
      flagType: "outlier",
      createdBy: owner,
    });
    const reader = await app.createTestUser();
    const token = await tokenFor(reader);
    const client = await connectMcpClient(app.application, { token, era });
    const body = { tableName, page: 2, pageSize: 100, flagged: "exclude" };
    const data = `/api/v1/experiments/${id}/data`;
    const distinct = { tableName, column: "device_name", limit: 1 };
    const cases = {
      "experiments.getExperimentData": { id, ...body },
      "experiments.queryExperimentData": { params: { id }, body },
      "experiments.getExperimentTableColumns": { id, tableName },
      "experiments.getDistinctColumnValues": { id, ...distinct },
    };
    expect(Object.keys(cases).sort()).toEqual(
      app.module
        .get(OperationCatalogue)
        .reads.filter((op) => "run" in op)
        .map(({ name }) => name)
        .sort(),
    );
    const call = async (name: string, input: Record<string, unknown>) => {
      const legacy = await client.callTool({
        name: TOOL_REGISTRY.call_operation.name,
        arguments: { name, input },
      });
      const direct = await client.callTool({ name: operationToolName(name), arguments: input });
      expect(!!direct.isError, name).toBe(!!legacy.isError);
      expect(direct.structuredContent, name).toEqual(legacy.structuredContent);
      return legacy;
    };
    try {
      const control = await app
        .post(`${data}/query`)
        .withAuth(reader)
        .send({ tableName, page: 2, pageSize: 100, orderBy: "timestamp", orderDirection: "DESC" })
        .expect(200);
      const [unfiltered] = zExperimentDataResponse.parse(control.body);
      expect(unfiltered.totalRows).toBe(102);
      expect(unfiltered.data?.rows.map((row) => row.id)).toEqual(["2", "1"]);
      const web = await app
        .post(`${data}/query`)
        .withAuth(reader)
        .send({ ...body, orderBy: "timestamp", orderDirection: "DESC" })
        .expect(200);
      const [table] = zExperimentDataResponse.parse(web.body);
      if (!table.data) throw new Error("Missing experiment data");
      const { columns, rows } = table.data;
      app.afterEach();
      expect(table.totalRows).toBe(unfiltered.totalRows - 1);
      expect(rows.map((row) => row.id)).toEqual(["2"]);
      const expected = {
        totalsSource: "separateQuery",
        nextPage: null,
        name: table.name,
        page: table.page,
        pageSize: table.pageSize,
        totalRows: table.totalRows,
        totalPages: table.totalPages,
        latestRowAt: table.latestRowAt,
        filterEvaluatedAt: table.filterEvaluatedAt,
        data: {
          ...table.data,
          rows: rows.map((row) => Object.fromEntries(columns.map(({ name }) => [name, row[name]]))),
        },
      };
      for (const name of [
        "experiments.getExperimentData",
        "experiments.queryExperimentData",
      ] as const) {
        const result = await call(name, cases[name]);
        expect(result.structuredContent, name).toEqual({ result: expected });
        expect(JSON.stringify(result.structuredContent)).not.toContain(contributor.name);
      }
      for (const [name, path] of [
        ["experiments.getExperimentTableColumns", `${data}/columns?tableName=raw_data`],
        [
          "experiments.getDistinctColumnValues",
          `${data}/distinct?tableName=raw_data&column=device_name&limit=1`,
        ],
      ] as const) {
        const native = await app.get(path).withAuth(reader).expect(200);
        expect((await call(name, cases[name])).structuredContent, name).toEqual({
          result: native.body as unknown,
        });
        // withAuth installs a web session for all requests until the harness clears it.
        app.afterEach();
        await app.get(path).set("Authorization", `Bearer ${token}`).expect(401);
      }
      await app
        .post(`${data}/query`)
        .set("Authorization", `Bearer ${token}`)
        .send(body)
        .expect(401);
      await app
        .get(`${data}?tableName=raw_data`)
        .set("Authorization", `Bearer ${token}`)
        .expect(401);

      for (const input of [
        { params: { id }, body: { ...body, tableName: "device" } },
        { params: { id }, body: { ...body, id: crypto.randomUUID() } },
        { params: { id }, body: { ...body, pageSize: 101 } },
        { params: { id }, body: { tableName } },
      ]) {
        expect((await call("experiments.queryExperimentData", input)).isError).toBe(true);
      }
    } finally {
      await client.close();
    }
  });

  it.each(["GET", "POST"])(
    "orders averages by derived and explicit output names on %s",
    async (method) => {
      const { id, owner } = await seed("private");
      const macro = "m10";
      await app.store.insert({
        table: "macro_results",
        format: "JSONEachRow",
        values: [1, 3, 7].map((v, i) => ({
          experiment_id: id,
          id: i + 1,
          raw_id: i + 1,
          timestamp: "2026-10-19 13:00:00",
          device_name: i < 2 ? "A" : "B",
          macro_id: macro,
          macro_output: { v },
          macro_output_text: JSON.stringify({ v }),
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: "2026-10-19 13:00:04",
        })),
      });
      await app.store.insert({
        table: "payload_schemas",
        format: "JSONEachRow",
        values: [
          {
            experiment_id: id,
            table_type: "macro",
            identifier: macro,
            payload: "macro_output",
            schema: "OBJECT<v: DOUBLE>",
            _commit_version: 1,
          },
        ],
      });
      const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
      const data = `/api/v1/experiments/${id}/data`;
      const name =
        method === "GET" ? "experiments.getExperimentData" : "experiments.queryExperimentData";
      try {
        for (const [alias, orderBy] of [
          [undefined, "v_avg"],
          ["average", "average"],
          [undefined, "not_an_output"],
        ] as const) {
          const body = {
            tableName: macro,
            aggregation: {
              groupBy: [{ column: "device_name" }],
              functions: [{ column: "v", function: "avg", alias }],
            },
            limit: 4,
            orderBy,
            orderDirection: "DESC",
          };
          const query = { ...body, aggregation: JSON.stringify(body.aggregation) };
          const web =
            method === "GET"
              ? await app.get(data).withAuth(owner).query(query)
              : await app
                  .post(data + "/query")
                  .withAuth(owner)
                  .send(body);
          app.afterEach();
          const invalid = orderBy === "not_an_output";
          // The native store currently rejects unknown sort keys during execution.
          if (invalid) expect(web.status).toBeGreaterThanOrEqual(400);
          else expect(web.status).toBe(200);
          const input = method === "GET" ? { id, ...query } : { params: { id }, body };
          for (const request of [
            { name: operationToolName(name), arguments: input },
            { name: "call_operation", arguments: { name, input } },
          ]) {
            const result = await client.callTool(request);
            if (invalid) {
              expect(result.isError).toBe(true);
              expect(JSON.stringify(result.content)).toContain("Use only listed columns.");
              expect(result.structuredContent).toBeUndefined();
              continue;
            }
            const rows = zExperimentDataResponse.parse(web.body)[0].data?.rows;
            expect(rows?.map((row) => Number(row[orderBy]))).toEqual([7, 2]);
            expect(result.structuredContent).toMatchObject({ result: { data: { rows } } });
          }
        }
      } finally {
        await client.close();
      }
    },
  );

  it("orders an aggregate by its output alias exactly as the native query does", async () => {
    const { id, owner } = await seed("private");
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    const body = {
      tableName,
      aggregation: {
        groupBy: [{ column: "device_name" }],
        functions: [{ column: "*", function: "count", alias: "reading_count" }],
      },
      limit: 4,
      orderBy: "reading_count",
      orderDirection: "DESC",
    };
    try {
      const web = await app
        .post("/api/v1/experiments/" + id + "/data/query")
        .withAuth(owner)
        .send(body)
        .expect(200);
      app.afterEach();
      const [table] = zExperimentDataResponse.parse(web.body);
      const rows = table.data?.rows;
      expect(rows?.map((row) => Number(row.reading_count))).toEqual([101, 1]);
      const name = "experiments.queryExperimentData";
      const input = { params: { id }, body };
      for (const request of [
        { name: operationToolName(name), arguments: input },
        { name: "call_operation", arguments: { name, input } },
      ]) {
        const answer = await client.callTool(request);
        expect(answer.structuredContent).toMatchObject({ result: { data: { rows } } });
      }
      const invalid = await client.callTool({
        name: operationToolName(name),
        arguments: { params: { id }, body: { ...body, orderBy: "not_an_output" } },
      });
      expect(invalid.isError).toBe(true);
    } finally {
      await client.close();
    }
  });
  it("keeps access guard details out of both generated and dotted reads", async () => {
    const { id, owner } = await seed("private");
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    const guard = vi
      .spyOn(CanAccessGuard.prototype, "decide")
      .mockRejectedValue(new NotFoundException(`Private experiment ${id}`));
    try {
      const name = "experiments.getExperimentData";
      const input = { id, tableName, page: 1, pageSize: 1 };
      const generic = await client.callTool({ name: "call_operation", arguments: { name, input } });
      expectToolRefusal(generic, "Not Found");
      const direct = await client.callTool({ name: operationToolName(name), arguments: input });
      expect(direct.isError).toBe(true);
      const [block] = z
        .tuple([z.object({ type: z.literal("text"), text: z.string() })])
        .parse(direct.content);
      expect(JSON.parse(block.text)).toMatchObject({ code: "NOT_FOUND", message: "Not Found" });
      expect(JSON.stringify([generic, direct])).not.toContain(id);
    } finally {
      guard.mockRestore();
      await client.close();
    }
  });

  it("returns the same corrective guidance without repeating unlisted fields", async () => {
    const { id, owner } = await seed("private");
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    try {
      const name = "experiments.queryExperimentData";
      const input = {
        params: { id },
        body: { tableName, page: 1, pageSize: 2, columns: "unlisted_column" },
      };
      const generic = await client.callTool({ name: "call_operation", arguments: { name, input } });
      const message = "Use only listed columns.";
      expectToolRefusal(generic, message);
      const direct = await client.callTool({ name: operationToolName(name), arguments: input });
      expect(direct.isError).toBe(true);
      const [block] = z
        .tuple([z.object({ type: z.literal("text"), text: z.string() })])
        .parse(direct.content);
      expect(JSON.parse(block.text)).toMatchObject({ code: "BAD_REQUEST", message });
      expect(JSON.stringify(direct)).not.toContain("unlisted_column");
    } finally {
      await client.close();
    }
  });

  it("rechecks the experiment reader for every measurement operation", async () => {
    const { id } = await seed("private");
    const other = await app.createTestUser();
    const client = await connectMcpClient(app.application, { token: await tokenFor(other), era });
    const body = { tableName, page: 1, pageSize: 1 };
    try {
      for (const [name, input] of [
        ["experiments.queryExperimentData", { params: { id }, body }],
        ["experiments.getExperimentData", { id, ...body }],
        ["experiments.getExperimentTableColumns", { id, tableName }],
        ["experiments.getDistinctColumnValues", { id, tableName, column: "device_name" }],
      ] as const) {
        const result = await client.callTool({
          name: TOOL_REGISTRY.call_operation.name,
          arguments: { name, input },
        });
        expect(result.isError, name).toBe(true);
        expect(result.structuredContent).toBeUndefined();
        const direct = await client.callTool({ name: operationToolName(name), arguments: input });
        expect(direct.isError, name).toBe(true);
        expect(direct.structuredContent).toBeUndefined();
      }
    } finally {
      await client.close();
    }
  });

  it("reads exact listed names without splitting commas or trimming spaces", async () => {
    const fields = { plot: "plain", " plot ": "padded", "plot,id": "combined" };
    const { id, owner } = await seed("private", fields);
    await app.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        {
          experiment_id: id,
          table_type: "static",
          identifier: tableName,
          payload: "questions_data",
          schema: "OBJECT<plot: STRING, ` plot `: STRING, `plot,id`: STRING>",
          _commit_version: 1,
        },
      ],
    });
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    try {
      const tables = await client.callTool({ name: list, arguments: { id } });
      const [raw] = zListExperimentTablesToolOutput.parse(tables.structuredContent).tables;
      const names = raw.columns.map(({ name }) => name);
      expect(names).toEqual(expect.arrayContaining(Object.keys(fields)));

      const select = (columns: string[]) =>
        client.callTool({ name: read, arguments: { id, tableName, columns, pageSize: 1 } });
      const selected = await select([" plot ", "plot,id"]);
      const page = zReadExperimentRowsToolOutput.parse(selected.structuredContent);
      expect(page.columns.map(({ name }) => name).sort()).toEqual([" plot ", "plot,id"]);
      expect(page.rows).toEqual([{ " plot ": "padded", "plot,id": "combined" }]);
      expect((await select(["plot"])).structuredContent).toMatchObject({
        rows: [{ plot: "plain" }],
      });

      const execute = vi.spyOn(app.module.get(GetExperimentDataUseCase), "execute");
      for (const name of [" plot", "plot,device_name"]) {
        expect((await select([name])).isError).toBe(true);
      }
      for (const columns of [" plot ", "plot,id"]) {
        const input = { id, tableName, columns, page: 1, pageSize: 1 };
        const refusal = await client.callTool({
          name: "call_operation",
          arguments: { name: "experiments.getExperimentData", input },
        });
        expectToolRefusal(
          refusal,
          "Use read_experiment_rows for exact column names containing commas or leading or trailing spaces.",
        );
      }
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("lists and pages a private table for a collaborator and matches Data tab refusals for another account", async () => {
    const { id } = await seed("private");
    const reader = await app.createTestUser();
    const other = await app.createTestUser();
    await app.addExperimentCollaborator(id, reader);
    const client = await connectMcpClient(app.application, { token: await tokenFor(reader), era });
    const denied = await connectMcpClient(app.application, { token: await tokenFor(other), era });
    try {
      const tables = await client.callTool({ name: list, arguments: { id } });
      const [raw] = zListExperimentTablesToolOutput.parse(tables.structuredContent).tables;
      expect(raw.columns).toContainEqual(expect.objectContaining({ name: "contributor" }));
      expect(tables.structuredContent).toEqual({
        tables: [
          {
            identifier: tableName,
            displayName: "Raw Data",
            totalRows: 102,
            columns: raw.columns,
          },
        ],
      });
      const page = await client.callTool({ name: read, arguments: { id, tableName } });
      expect(page.structuredContent).toMatchObject({
        page: 1,
        pageSize: 100,
        totalRows: 102,
        totalPages: 2,
        nextPage: 2,
      });
      expect(zReadExperimentRowsToolOutput.parse(page.structuredContent).rows).toHaveLength(100);
      expect(JSON.stringify(page.structuredContent)).toContain(contributor.name);
      expect(page.structuredContent).not.toHaveProperty("catalog_name");

      for (const [name, path, args] of [
        [list, "tables", { id }],
        [read, "data?tableName=raw_data", { id, tableName }],
      ] as const) {
        const response = await app
          .get(`/api/v1/experiments/${id}/${path}`)
          .withAuth(other)
          .expect(403);
        const { message } = z.object({ message: z.string() }).parse(response.body);
        expectToolRefusal(await denied.callTool({ name, arguments: args }), message);
      }
    } finally {
      await client.close();
      await denied.close();
    }
  });

  it("uses the same pseudonyms as the public Data tab through the last filtered page and keeps rows and filters out of logs", async () => {
    const { id, owner } = await seed("public");
    const reader = await app.createTestUser();
    // The in-process test client skips the middleware that scopes the agent log policy.
    const client = new Client(
      { name: "openjii-data-spec", version: "1.0" },
      { versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(MCP_PATH, await app.application.getUrl()), {
        requestInit: { headers: { Authorization: `Bearer ${await tokenFor(reader)}` } },
      }),
    );
    const columns = ["id", "contributor", "device_name"];
    const filters = [{ column: "device_name", operator: "equals", value: "measurement-marker" }];
    try {
      const response = await app
        .post(`/api/v1/experiments/${id}/data/query`)
        .withAuth(reader)
        .send({
          tableName,
          columns: columns.join(","),
          filters,
          page: 1,
          pageSize: 100,
          orderBy: "timestamp",
          orderDirection: "DESC",
        })
        .expect(200);
      const firstRows = zExperimentDataResponse.parse(response.body)[0].data?.rows;
      expect(firstRows).toHaveLength(100);
      const masked = z.string().parse(firstRows?.[0].contributor);
      const { id: pseudonym } = z
        .object({ id: z.string().regex(/^Contributor-[A-F0-9]{6}$/) })
        .parse(JSON.parse(masked));
      expect(JSON.parse(masked)).toEqual({ id: pseudonym, name: pseudonym, avatar: null });

      written.length = 0;
      const call = (args: Record<string, unknown>) =>
        client.callTool({ name: read, arguments: { id, tableName, columns, filters, ...args } });
      const full = await client.callTool({ name: read, arguments: { id, tableName, pageSize: 1 } });
      expect(full.structuredContent).toMatchObject({ rows: [{ contributor: masked }] });
      const first = await call({});
      expect(first.structuredContent).toMatchObject({
        totalRows: 101,
        pageSize: 100,
        nextPage: 2,
        rows: firstRows,
      });
      const last = await call({ page: 2 });
      expect(last.structuredContent).toMatchObject({
        totalRows: 101,
        nextPage: null,
        rows: [{ id: "2", contributor: masked }],
      });
      const byId = (value: string) =>
        call({ filters: [{ column: "contributor.id", operator: "equals", value }], pageSize: 1 });
      expect((await byId(pseudonym)).structuredContent).toMatchObject({
        totalRows: 102,
        nextPage: 2,
      });
      expect((await byId(owner)).structuredContent).toMatchObject({
        rows: [],
        totalRows: 0,
        nextPage: null,
      });
      for (const args of [
        { columns: ["contributor.name"] },
        { filters: [{ column: "contributor.name", operator: "equals", value: contributor.name }] },
        { tableName: "unknown-table-marker" },
        { tableName: "device" },
      ]) {
        const refusal = await call(args);
        expect(refusal.isError).toBe(true);
        expect(JSON.stringify(refusal)).not.toMatch(
          /unknown-table-marker|Synthetic Contributor|measurement-marker/,
        );
      }
      vi.spyOn(app.module.get(ExperimentStoreReadsService), "runQuery").mockResolvedValueOnce(
        failure(AppError.badRequest("SELECT measurement-marker")),
      );
      const failed = await call({});
      expect(failed.isError).toBe(true);
      expect(JSON.stringify(failed)).not.toContain("measurement-marker");
      const execute = vi.spyOn(app.module.get(GetExperimentDataUseCase), "execute");
      for (const invalid of [{ pageSize: 101 }, { pageSize: "2" }, { limit: 101 }]) {
        expect((await call(invalid)).isError).toBe(true);
      }
      expect(execute).not.toHaveBeenCalled();
      execute.mockResolvedValueOnce(failure(AppError.timeout("measurement-marker")));
      expectToolRefusal(
        await call({}),
        "The read timed out. Ask for fewer rows with a smaller pageSize.",
      );

      const recorded = written.join("\n");
      expect(recorded).toContain("getExperimentData");
      for (const value of [owner, contributor.name, contributor.image, "unknown-table-marker"]) {
        expect(JSON.stringify([full, first, last])).not.toContain(value);
        expect(recorded).not.toContain(value);
      }
      expect(recorded).not.toContain(pseudonym);
      expect(recorded).not.toContain("measurement-marker");
    } finally {
      await client.close();
    }
  });

  it("returns the public Data tab's table list and revisions without the device table", async () => {
    const { id } = await seed("public");
    const reader = await app.createTestUser();
    const client = await connectMcpClient(app.application, { token: await tokenFor(reader), era });
    try {
      const web = await app.get(`/api/v1/experiments/${id}/tables`).withAuth(reader).expect(200);
      const tables = zExperimentTablesMetadataList.parse(web.body);
      expect(tables.map(({ identifier }) => identifier)).toEqual([tableName]);
      expect(tables[0].totalRows).toBe(102);
      expect(tables[0]).toHaveProperty("schemaRevision");
      const result = await client.callTool({
        name: TOOL_REGISTRY.call_operation.name,
        arguments: { name: "experiments.getExperimentTables", input: { id } },
      });
      expect(result.structuredContent).toEqual({ result: tables });
    } finally {
      await client.close();
    }
  });
});
