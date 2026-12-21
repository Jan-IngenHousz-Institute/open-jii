import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { ForbiddenException, HttpException } from "@nestjs/common";
import type { McpContext, McpServing } from "@nestjs/mcp";
import { COMMON_ERROR_STATUSES } from "@orpc/client";
import { openapi } from "@orpc/openapi";
import { onTestFinished } from "vitest";
import { z } from "zod";

import { basicRead } from "@repo/api/shared/basic-read";
import { db } from "@repo/database";
import { API_READ, MCP_SCOPES } from "@repo/mcp/tool-registry";

import { ApiGrantService } from "../auth/api-grant";
import { buildReadCatalogue } from "./operation-catalogue";
import { operationToolName } from "./operation-name";
import { createOperationRegistrar } from "./orpc-registrar";

const domain = "orchard" + crypto.randomUUID().replaceAll("-", "");
const canonical = domain + ".listObservations";
const name = domain + "_listObservations";
const catalogue = buildReadCatalogue({
  [domain]: {
    listObservations: basicRead("List observations for a sample.")
      .meta(
        openapi({
          method: "GET",
          path: "/api/v1/orchards/{id}/observations",
          summary: "List observations",
        }),
      )
      .input(z.object({ id: z.guid() }))
      .output(z.array(z.object({ result: z.number() }))),
  },
});
const id = crypto.randomUUID();
const setup = (clientId: string): McpServing => ({
  era: "modern",
  transport: "http",
  authInfo: { clientId, token: "private-token", scopes: [MCP_SCOPES.read] },
});
async function connect(
  registrar: ReturnType<typeof createOperationRegistrar>,
  serving: McpServing,
) {
  const server = new McpServer({ name: "local", version: "1" });
  server.registerTool("who_am_i", { inputSchema: z.object({}) }, () => ({
    content: [{ type: "text", text: "me" }],
  }));
  const client = new Client({ name: "local", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  onTestFinished(async () => {
    await client.close();
    await server.close();
  });
  await registrar.register(server, serving);
  await server.connect(a);
  await client.connect(b);
  return client;
}
it("registers a new contract domain alongside existing tools and dispatches its dotted name", async () => {
  const call = vi.fn((_args: unknown, _ctx: McpContext) =>
    Promise.resolve({ result: [{ result: 2 }] }),
  );
  const client = await connect(
    createOperationRegistrar({ grants: { require: vi.fn() }, catalogue, call }),
    setup("reader"),
  );
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["who_am_i", name]));
  expect(tools).toHaveLength(2);
  const published = tools.find((t) => t.name === name);
  expect(published?.description).toContain("List observations");
  expect(published).toMatchObject({
    annotations: { readOnlyHint: true },
    inputSchema: { required: ["id"] },
    outputSchema: { properties: { result: { type: "array" } } },
  });
  const reply = await client.callTool({ name, arguments: { id } });
  expect(reply.structuredContent).toEqual({ result: [{ result: 2 }] });
  expect(call).toHaveBeenCalledOnce();
  const [[request, context]] = call.mock.calls;
  expect(request).toEqual({ name: canonical, input: { id } });
  expect(context.authInfo?.clientId).toBe("reader");
  expect(context.signal).toBeInstanceOf(AbortSignal);
  expect(JSON.stringify({ reply, tools })).not.toContain("private-token");
});
it("keeps caller context separate and sanitizes denied reads", async () => {
  const denied = new ForbiddenException("private-token");
  const onError = vi.fn();
  const registrar = createOperationRegistrar(
    {
      grants: { require: vi.fn() },
      catalogue,
      call: (_args, ctx: McpContext) =>
        ctx.authInfo?.clientId === "reader"
          ? Promise.resolve({ result: [] })
          : Promise.reject(denied),
    },
    onError,
  );
  const clients = await Promise.all(
    ["reader", "other"].map((key) => connect(registrar, setup(key))),
  );
  const [success, refused] = await Promise.all(
    clients.map((c) => c.callTool({ name, arguments: { id } })),
  );
  expect(success.structuredContent).toEqual({ result: [] });
  expect(refused.isError).toBe(true);
  expect(JSON.stringify(refused)).toContain("FORBIDDEN");
  expect(JSON.stringify(refused)).not.toContain("private-token");
  expect(onError).toHaveBeenCalledWith(denied, name, undefined);
});
it("keeps generated tools unavailable outside a verified read grant, including revocation", async () => {
  const call = vi.fn();
  const registrar = createOperationRegistrar({ grants: { require: vi.fn() }, catalogue, call });
  const none = await connect(registrar, { transport: "http", era: "legacy" });
  expect((await none.listTools()).tools.map((t) => t.name)).toEqual(["who_am_i"]);
  const serving = setup("reader");
  const ready = await connect(registrar, serving);
  serving.authInfo?.scopes.pop();
  expect((await ready.callTool({ name, arguments: { id } })).isError).toBe(true);
  expect(call).not.toHaveBeenCalled();
});
it("fails on aliases, legacy collisions and non-portable tool names", () => {
  const [operation] = catalogue;
  if (!("requestPath" in operation)) throw new Error("Missing test operation");
  const create = (...names: string[]) =>
    createOperationRegistrar({
      grants: { require: vi.fn() },
      catalogue: names.map((name) => ({ ...operation, name })),
      call: vi.fn(),
    });
  expect(() => create("one.two_three", "one_two.three")).toThrow();
  expect(() => create("who.am_i")).toThrow();
  expect(() => operationToolName("abc.bad!name")).toThrow();
  expect(() => operationToolName("a".repeat(65))).toThrow();
  expect(operationToolName("d.group.getItem")).toBe("d_group_getItem");
});

it("lists every admitted projection with its bounded, public wire schema", async () => {
  const { candidates } = await import("../../../../../test/mcp/catalogue.fixture");
  const client = await connect(
    createOperationRegistrar({
      grants: { require: vi.fn() },
      catalogue: candidates,
      call: vi.fn(),
    }),
    setup("reader"),
  );
  const { tools } = await client.listTools();
  expect(tools).toHaveLength(candidates.length + 1);
  for (const op of candidates) {
    const descriptor = tools.find((tool) => tool.name === operationToolName(op.name));
    const { $schema: _schema, ...input } = op.inputSchema;
    const { $schema: _outputSchema, $defs, ...result } = op.outputSchema;
    const alternatives = input.anyOf ?? input.oneOf ?? input.allOf;
    if (alternatives) {
      const field = z.record(z.string(), z.unknown());
      const fields = z.record(z.string(), field);
      const branches = z.array(z.object({ properties: fields })).parse(alternatives);
      const listed = fields.parse(descriptor?.inputSchema.properties);
      const names = new Set(branches.flatMap((b) => Object.keys(b.properties)));
      expect(new Set(Object.keys(listed)), op.name).toEqual(names);
      for (const { properties } of branches) {
        for (const [name, { default: _default, ...shape }] of Object.entries(properties)) {
          const advertised = listed[name];
          const variants = advertised.anyOf ?? advertised.allOf;
          expect([advertised, ...z.array(field).parse(variants ?? [])], name).toContainEqual(shape);
        }
      }
    } else {
      expect(descriptor?.inputSchema, op.name).toMatchObject(input);
    }
    expect(descriptor?.outputSchema, op.name).not.toHaveProperty("properties.result.$schema");
    expect(descriptor?.outputSchema, op.name).toMatchObject({
      ...($defs ? { $defs } : {}),
      properties: { result },
    });
  }
});

it("refuses a response outside the published view without leaking it or retrying", async () => {
  const call = vi.fn(() => Promise.resolve({ result: [{ result: 2, account: "private-token" }] }));
  const client = await connect(
    createOperationRegistrar({ grants: { require: vi.fn() }, catalogue, call }),
    setup("reader"),
  );
  const reply = await client.callTool({ name, arguments: { id } });
  expect(reply.isError).toBe(true);
  expect(reply.structuredContent).toBeUndefined();
  expect(JSON.stringify(reply)).not.toContain("private-token");
  expect(call).toHaveBeenCalledOnce();
});

it("passes HTTP disconnects through the same request context as native calls", async () => {
  const abort = new AbortController();
  const serving = {
    ...setup("reader"),
    requestInfo: new Request("http://localhost/mcp", { signal: abort.signal }),
  };
  const call = vi.fn((_args: unknown, _ctx: McpContext) => {
    abort.abort();
    return Promise.reject(new Error("cancelled"));
  });
  const client = await connect(
    createOperationRegistrar({ grants: { require: vi.fn() }, catalogue, call }),
    serving,
  );
  const reply = await client.callTool({ name, arguments: { id } });
  expect(reply.isError).toBe(true);
  expect(call).toHaveBeenCalledOnce();
  const [[, context]] = call.mock.calls;
  expect(context.requestInfo).toBe(serving.requestInfo);
  expect(context.requestInfo?.signal.aborted).toBe(true);
});

it("maps each supported HTTP status to one unambiguous tool error code", () => {
  const statuses = Object.values(COMMON_ERROR_STATUSES);
  expect(new Set(statuses).size).toBe(statuses.length);
});
it.each([413, 504])("provides safe narrowing guidance for read status %i", async (status) => {
  const client = await connect(
    createOperationRegistrar({
      grants: { require: vi.fn() },
      catalogue,
      call: () => Promise.reject(new HttpException("provider-secret", status)),
    }),
    setup("reader"),
  );
  const reply = await client.callTool({ name, arguments: { id } });
  expect(reply.isError).toBe(true);
  expect(JSON.stringify(reply.content)).toContain("Narrow the request");
  expect(JSON.stringify(reply)).not.toContain("provider-secret");
});

it("cancels the registration grant lookup with the serving HTTP request", async () => {
  const registrar = createOperationRegistrar({
    grants: new ApiGrantService(db),
    catalogue,
    call: vi.fn(),
  });
  const serving = setup("reader");
  serving.authInfo?.scopes.push(API_READ);
  const closed = new Error("Request closed");
  const requestInfo = new Request("http://localhost/mcp", { signal: AbortSignal.abort(closed) });
  const server = new McpServer({ name: "local", version: "1" });
  onTestFinished(() => server.close());
  await expect(registrar.register(server, { ...serving, requestInfo })).rejects.toBe(closed);
});
