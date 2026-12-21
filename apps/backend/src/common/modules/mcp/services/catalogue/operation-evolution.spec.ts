import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { Controller, ForbiddenException } from "@nestjs/common";
import type { McpContext } from "@nestjs/mcp";
import { Test } from "@nestjs/testing";
import { oc } from "@orpc/contract";
import { Implement } from "@orpc/nest";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { basicRead } from "@repo/api/shared/basic-read";
import { MCP_SCOPES, mcpResource } from "@repo/auth/mcp";

// Recompile the application against successive versions of one ordinary API contract.
// Only the transport and account boundary are stubbed. No operation is registered in the test.
it("tracks basic opt-in, schema changes, opt-out and route removal", async () => {
  const domain = "observations" + crypto.randomUUID().replaceAll("-", "");
  const name = domain + ".listReadings";
  const wireName = domain + "_listReadings";
  const id = crypto.randomUUID();
  const context: McpContext = {
    kind: "tool",
    name: "find_operation",
    transport: "http",
    era: "modern",
    server: {} as McpContext["server"],
    signal: new AbortController().signal,
    reportProgress: () => Promise.resolve(),
    authInfo: {
      clientId: "test",
      scopes: [MCP_SCOPES.read],
      resource: new URL(mcpResource),
      token: "test",
      expiresAt: Math.floor(Date.now() / 1000) + 60,
      extra: { userId: id },
    },
  };
  const route = openapi({
    method: "GET",
    path: "/api/v1/experiments/{id}/observations",
    successStatus: 200,
  });
  const unmarked = oc
    .meta(route)
    .input(z.object({ id: z.guid() }))
    .output(z.array(z.string()));
  const procedure = basicRead("List the experiment’s observations.").meta(route);
  const first = procedure.input(z.object({ id: z.guid() })).output(z.array(z.string()));
  const versions = [
    first,
    procedure
      .input(z.object({ id: z.guid(), filter: z.string() }))
      .output(z.object({ count: z.number() })),
    unmarked,
    undefined,
  ];
  for (const [index, version] of versions.entries()) {
    vi.resetModules();
    vi.doMock("@repo/api/contract", () => ({
      contract: {
        ...contract,
        ...(version ? { [domain]: { listReadings: version } } : {}),
      },
    }));
    try {
      const { OperationTools } = await import("../dispatch/operation-tools");
      const { createOperationRegistrar } = await import("./orpc-registrar");
      const { InternalOperationDispatch } = await import("../dispatch/internal-operation-dispatch");
      const { McpIdentity } = await import("../auth/mcp-tokens");
      const { McpCalls } = await import("../calls/mcp-calls");
      const { OperationCatalogue } = await import("./operation-catalogue");
      const { readBindingsProvider } = await import(
        "../../../../../authorization/native-read-bindings"
      );
      const account = { id, name: "Researcher", email: "reader@example.com" };
      const caller = { resolve: () => Promise.resolve(account) };
      const result = index === 0 ? ["first"] : { count: 1 };
      const get = vi.fn(() => Promise.resolve(result));
      const { Session } = await import("@thallesp/nestjs-better-auth");
      @Controller()
      class ObservationController {
        @Implement(version ?? first)
        observations(@Session() _session: unknown): never {
          throw new Error("Dispatch is stubbed here");
        }
      }
      const { MCP_AGENT_WRITES } = await import("../dispatch/agent-write.port");
      const { ApiGrantService } = await import("../auth/api-grant");
      const module = await Test.createTestingModule({
        controllers: version ? [ObservationController] : [],
        providers: [
          OperationTools,
          { provide: MCP_AGENT_WRITES, useValue: {} },
          { provide: ApiGrantService, useValue: {} },
          OperationCatalogue,
          readBindingsProvider,
          { provide: McpIdentity, useValue: caller },
          { provide: McpCalls, useValue: { nameOperation: vi.fn() } },
          { provide: InternalOperationDispatch, useValue: { get, timeoutMs: 10000 } },
        ],
      }).compile();
      const server = new McpServer({ name: "local", version: "1" });
      const client = new Client({ name: "local", version: "1" });
      try {
        module.get(OperationCatalogue).initialize();
        const tools = module.get(OperationTools);
        await createOperationRegistrar(tools).register(server, context);
        const [a, b] = InMemoryTransport.createLinkedPair();
        await server.connect(a);
        await client.connect(b);
        const descriptor = (await client.listTools()).tools.find((tool) => tool.name === wireName);
        const call = (input: Record<string, unknown>) =>
          client.callTool({ name: wireName, arguments: input });
        const direct = (await tools.find({ query: name }, context)).operations.find(
          (op) => op.name === name,
        );
        if (!version || version === unmarked) {
          expect(direct).toBeUndefined();
          expect(descriptor).toBeUndefined();
          await expect(call({ id })).rejects.toThrow();
          await expect(tools.call({ name, input: { id } }, context)).rejects.toMatchObject({
            status: 404,
          });
          expect(get).not.toHaveBeenCalled();
          continue;
        }
        expect(direct).toBeDefined();
        expect(descriptor?.description).toEqual(direct?.description);
        expect(descriptor?.inputSchema.required).toEqual(index === 0 ? ["id"] : ["id", "filter"]);
        expect(descriptor?.outputSchema).toMatchObject({
          properties: { result: { type: index === 0 ? "array" : "object" } },
        });
        const input = index === 0 ? { id } : { id, filter: "new" };
        expect((await call(input)).structuredContent).toEqual({ result });
        expect((await tools.call({ name, input }, context)).result).toEqual(result);
        expect(get).toHaveBeenCalledWith(
          `/api/v1/experiments/${id}/observations${index === 0 ? "" : "?filter=new"}`,
          account,
          expect.objectContaining({ operation: name }),
        );
        if (index === 1) {
          expect((await call({ id })).isError).toBe(true);
          expect(get).toHaveBeenCalledTimes(2);
        }
        get.mockRejectedValue(new ForbiddenException());
        await expect(tools.call({ name, input }, context)).rejects.toMatchObject({ status: 403 });
        const refused = await call(input);
        expect(refused.isError).toBe(true);
        expect(JSON.stringify(refused)).toContain("FORBIDDEN");
        expect(get).toHaveBeenCalledTimes(4);
      } finally {
        await client.close();
        await server.close();
        await module.close();
      }
    } finally {
      vi.doUnmock("@repo/api/contract");
      vi.resetModules();
    }
  }
});
