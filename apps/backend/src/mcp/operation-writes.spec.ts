import { Body, Controller, HttpException, Post, Res } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { McpModule } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { Test } from "@nestjs/testing";
import { ORPCError } from "@orpc/server";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import type { Response } from "express";
import type { App } from "supertest/types";

import { agentChangeFixture } from "@repo/api/fixtures/agent-change";
import { auth } from "@repo/auth/server";
import { MCP_SCOPES, TOOL_REGISTRY, TOOL_NAMES } from "@repo/mcp/tool-registry";

import { AuthorizationService } from "../authorization/authorization.service";
import { CanCreateInOrg } from "../authorization/can-create-in-org.guard";
import { SessionGuard, SkipSessionLookup } from "../common/guards/session.guard";
import { ExperimentDataTools } from "../experiments/presentation/experiment-data.tools";
import { ExperimentTools } from "../experiments/presentation/experiment.tools";
import { FetchTools } from "../search/presentation/fetch.tools";
import { SearchTools } from "../search/presentation/search.tools";
import { UserTools } from "../users/presentation/user.tools";
import { InternalOperationDispatch, OPERATION_LIMITS } from "./internal-operation-dispatch";
import { McpCaller } from "./mcp-caller";
import { McpCalls } from "./mcp-calls";
import { DOCUMENT_WRITES } from "./operation-catalogue";
import { OperationTools, MCP_WRITE_GRANT, MCP_CHANGE_STORE } from "./operation-tools";
import type { McpChangeStore } from "./operation-tools";

const userId = crypto.randomUUID();
const grant = {
  userId,
  clientId: crypto.randomUUID(),
  clientName: "Research lab",
  grantId: crypto.randomUUID(),
};
const { macro, protocol, draft } = agentChangeFixture(userId);
const id = crypto.randomUUID();
const create = {
  name: "Light",
  visibility: "private",
  organizationId: crypto.randomUUID(),
};
const idempotencyKey = crypto.randomUUID();
const cases = [
  ["protocols.createProtocol", { ...create, family: protocol.family, code: protocol.code }],
  [
    "macros.createMacro",
    { ...create, language: macro.language, code: macro.code, forkedFrom: macro.id },
  ],
  ["workbooks.createWorkbook", { ...create, cells: draft.cells }],
] as const;

const save = vi.fn((_body: unknown): unknown => ({ id, name: "Saved", revision: "2" }));

@Controller("api/v1")
class WriteRoutes {
  @Post(["protocols", "macros", "workbooks"])
  @CanCreateInOrg()
  create(@Body() body: unknown, @Res() response: Response) {
    const result = save(body);
    if (result === undefined) {
      response.flushHeaders();
      setImmediate(() => response.destroy());
      return;
    }
    response.json(result);
  }
}

describe("direct MCP writes through the HTTP guards", () => {
  let app: INestApplication<App>;
  let client: Awaited<ReturnType<typeof connectMcpClient>>;
  const member = vi.fn();
  const can = vi.fn();
  const requireGrant = vi.fn();
  const begin = vi.fn<McpChangeStore["begin"]>();
  const finish = vi.fn<McpChangeStore["finish"]>();
  const writeId = crypto.randomUUID();
  const writer = crypto.randomUUID();
  const resource = "https://" + crypto.randomUUID() + ".invalid";
  beforeAll(async () => {
    vi.stubEnv("AGENT_WRITES_ENABLED", "true");
    const module = await Test.createTestingModule({
      imports: [
        AuthModule.forRoot({ auth, disableGlobalAuthGuard: true, disableControllers: true }),
        McpModule.forRoot({
          name: "write-test",
          version: "1",
          decorators: [SkipSessionLookup()],
          auth: {
            resource,
            authorizationServers: [resource],
            scopesSupported: [MCP_SCOPES.read, MCP_SCOPES.write],
            requiredScopes: [MCP_SCOPES.read],
            verifier: {
              verifyAccessToken: (token: string) =>
                Promise.resolve({
                  token,
                  resource: new URL(resource),
                  expiresAt: Math.floor(Date.now() / 1000) + 60,
                  clientId: grant.clientId,
                  extra: { userId },
                  scopes:
                    token === writer ? [MCP_SCOPES.read, MCP_SCOPES.write] : [MCP_SCOPES.read],
                }),
            },
          },
        }),
      ],
      controllers: [WriteRoutes],
      providers: [
        OperationTools,
        InternalOperationDispatch,
        { provide: APP_GUARD, useClass: SessionGuard },
        { provide: AuthorizationService, useValue: { isOrgMember: member, can } },
        { provide: McpCaller, useValue: { resolve: () => Promise.resolve({ id: userId }) } },
        McpCalls,
        ExperimentDataTools,
        ExperimentTools,
        FetchTools,
        SearchTools,
        UserTools,
        { provide: MCP_WRITE_GRANT, useValue: requireGrant },
        { provide: MCP_CHANGE_STORE, useValue: { begin, finish } },
      ],
    })
      .useMocker((token) => (token === OPERATION_LIMITS ? undefined : {}))
      .compile();
    app = module.createNestApplication();
    await app.init();
    client = await connectMcpClient(app, { token: writer });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth.api.getSession).mockResolvedValue({ user: { id: userId } } as Awaited<
      ReturnType<typeof auth.api.getSession>
    >);
    member.mockResolvedValue(true);
    can.mockResolvedValue({ allow: true });
    requireGrant.mockResolvedValue(grant);
    begin.mockResolvedValue({ replayed: false, writeId });
  });
  afterAll(async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
    vi.unstubAllEnvs();
    await client.close();
    await app.close();
  });
  const call = (name: string, input: Record<string, unknown>) =>
    client.callTool({ name: "call_operation", arguments: { name, input, idempotencyKey } });
  it("only exposes explicitly enrolled operations to a connection with write scope", async () => {
    for (const [name] of cases)
      expect(DOCUMENT_WRITES.find((op) => op.name === name)?.inputSchema).not.toHaveProperty(
        "properties.idempotencyKey",
      );
    const read = await connectMcpClient(app, { token: crypto.randomUUID() });
    try {
      const find = { name: "find_operation", arguments: { query: "macros.createMacro" } };
      expect((await client.callTool(find)).structuredContent).toMatchObject({
        operations: [{ name: "macros.createMacro", requiredScope: MCP_SCOPES.write }],
      });
      expect(JSON.stringify((await read.callTool(find)).structuredContent)).not.toContain(
        "macros.createMacro",
      );
      expect(
        (
          await read.callTool({
            name: "call_operation",
            arguments: { name: cases[0][0], input: cases[0][1], idempotencyKey },
          })
        ).isError,
      ).toBe(true);
      expect(begin).not.toHaveBeenCalled();
    } finally {
      await read.close();
    }
  });
  it.each(cases)("checks access and records %s", async (name, input) => {
    const result = await call(name, input);
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    expect(requireGrant).toHaveBeenCalledTimes(2);
    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({
        userId,
        clientId: grant.clientId,
        operation: name,
        idempotencyKey,
      }),
      expect.any(AbortSignal),
    );
    const request = begin.mock.calls[0][0];
    expect(request).not.toHaveProperty("input");
    expect(request.requestId).toMatch(/^[a-f0-9-]{36}$/);
    expect(request.requestHash).toMatch(/^[a-f0-9]{64}$/);
    expect(save).toHaveBeenCalledWith(
      Object.fromEntries(
        Object.entries(input).filter(([key]) => key !== "id" && key !== "idempotencyKey"),
      ),
    );
    expect(member).toHaveBeenCalledWith(userId, input.organizationId);
    expect(finish).toHaveBeenCalledWith(
      writeId,
      expect.objectContaining({
        outcome: "succeeded",
        targetId: id,
        afterRevision: "2",
      }),
    );
  });
  it.each(cases)("records a route guard refusal on %s", async (name, input) => {
    member.mockResolvedValue(false);
    can.mockResolvedValue({ allow: false });
    expect((await call(name, input)).isError).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith(writeId, { outcome: "failed" });
  });
  it("refuses a revoked grant before reserving a write", async () => {
    requireGrant.mockRejectedValueOnce(new HttpException("Disconnected", 403));
    expect((await call(...cases[0])).isError).toBe(true);
    expect(begin).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  it("requires a create key and refuses execution and deletion", async () => {
    for (const [name, input] of [
      ["macros.executeMacro", { id }],
      ["macros.executeMacroInline", {}],
      ["workbooks.deleteWorkbook", { id }],
    ] as const)
      expect(
        (await client.callTool({ name: "call_operation", arguments: { name, input } })).isError,
      ).toBe(true);
    for (const args of [
      { name: cases[0][0], input: cases[0][1] },
      { name: cases[0][0], input: { ...cases[0][1], idempotencyKey } },
      { name: cases[0][0], input: cases[0][1], idempotencyKey: "invalid\0key" },
      { name: cases[0][0], input: cases[0][1], idempotencyKey: "a".repeat(129) },
      { name: "macros.listMacros", input: {}, idempotencyKey },
    ]) {
      const result = await client.callTool({ name: "call_operation", arguments: args });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("idempotencyKey");
    }
    expect(begin).not.toHaveBeenCalled();
  });
  it("returns the route response after an authorized keyed retry", async () => {
    const response = { ...macro, revision: "2" };
    begin.mockResolvedValueOnce({ replayed: true, response });
    expect((await call(...cases[1])).structuredContent).toEqual({ result: response });
    expect(save).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
  });
  it("reports an unavailable or oversized saved response without repeating it", async () => {
    for (const response of [null, { code: "x".repeat(1024 * 1024) }]) {
      begin.mockResolvedValueOnce({ replayed: true, response });
      const answer = await call(...cases[1]);
      expect(answer.isError).toBe(true);
      expect(JSON.stringify(answer.content)).toContain("Do not repeat");
    }
    expect(save).not.toHaveBeenCalled();
  });
  it("names invalid Unicode before a grant check or reservation", async () => {
    const result = await call(cases[1][0], { ...cases[1][1], name: "invalid\ud800" });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("Invalid input at name");
    expect(requireGrant).not.toHaveBeenCalled();
    expect(begin).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  it("names idempotency and stale revision conflicts", async () => {
    const { tools } = await client.listTools();
    expect(tools.find((tool) => tool.name === "call_operation")?.outputSchema).toMatchObject({
      type: "object",
      properties: {
        result: {},
        code: { enum: ["stale_source", "idempotency_conflict"] },
        currentRevision: { type: "string" },
      },
      oneOf: [{ required: ["result"] }, { required: ["code"] }],
    });
    begin.mockRejectedValueOnce(new ORPCError("idempotency_conflict", { status: 409 }));
    expect(await call(...cases[0])).toMatchObject({
      isError: true,
      structuredContent: { code: "idempotency_conflict" },
    });
    save.mockImplementationOnce(() => {
      throw new HttpException({ code: "idempotency_conflict", message: "key in use" }, 409);
    });
    const collision = await call(...cases[0]);
    expect(JSON.stringify(collision.content)).toContain("idempotency_conflict:");
    expect(collision).toMatchObject({
      isError: true,
      structuredContent: { code: "idempotency_conflict" },
    });
    save.mockImplementationOnce(() => {
      throw new HttpException(
        { code: "stale_source", message: "stale", data: { currentRevision: "42" } },
        409,
      );
    });
    const stale = await call(...cases[1]);
    expect(JSON.stringify(stale.content)).toContain("stale_source: Refresh");
    expect(stale).toMatchObject({
      isError: true,
      structuredContent: { code: "stale_source", currentRevision: "42" },
    });
  });
  it.each(["modern", "legacy"] as const)(
    "advertises the same tools with authorization-specific annotations for %s",
    async (era) => {
      const read = await connectMcpClient(app, { era, token: crypto.randomUUID() });
      const write = await connectMcpClient(app, { era, token: writer });
      const annotations = async (connection: typeof client) => {
        const { tools } = await connection.listTools();
        expect(tools.map(({ name }) => name).sort()).toEqual([...TOOL_NAMES].sort());
        for (const name of TOOL_NAMES) {
          if (name !== "call_operation")
            expect(tools.find((tool) => tool.name === name)?.annotations).toEqual(
              TOOL_REGISTRY[name].annotations,
            );
        }
        return tools.find(({ name }) => name === "call_operation")?.annotations;
      };
      try {
        expect(await annotations(read)).toEqual(TOOL_REGISTRY.call_operation.annotations);
        expect(await annotations(write)).toEqual({
          readOnlyHint: false,
          idempotentHint: false,
          destructiveHint: true,
          openWorldHint: true,
        });
        expect(await annotations(read)).toEqual(TOOL_REGISTRY.call_operation.annotations);
      } finally {
        await write.close();
        await read.close();
      }
    },
  );

  it("hides and refuses writes while disabled even with a write grant", async () => {
    vi.stubEnv("AGENT_WRITES_ENABLED", "false");
    try {
      const result = await client.callTool({
        name: "find_operation",
        arguments: { query: cases[0][0] },
      });
      expect(JSON.stringify(result.structuredContent)).not.toContain(cases[0][0]);
      expect((await call(...cases[0])).isError).toBe(true);
      expect(begin).not.toHaveBeenCalled();
    } finally {
      vi.stubEnv("AGENT_WRITES_ENABLED", "true");
    }
  });

  it.each([true, false])("rechecks grant after begin, replay=%s", async (replayed) => {
    if (replayed) begin.mockResolvedValueOnce({ replayed: true, response: { id } });
    requireGrant
      .mockResolvedValueOnce(grant)
      .mockRejectedValueOnce(new HttpException("Disconnected", 403));
    expect((await call(...cases[0])).isError).toBe(true);
    expect(save).not.toHaveBeenCalled();
    if (replayed) expect(finish).not.toHaveBeenCalled();
    else expect(finish).toHaveBeenCalledWith(writeId, { outcome: "failed" });
  });

  it("finishes a write when the document omits revision", async () => {
    save.mockReturnValueOnce({ id, name: "Saved", code: macro.code });
    const result = await call(...cases[2]);
    const response = { id, name: "Saved", code: macro.code };
    expect(result.structuredContent).toEqual({ result: response });
    expect(finish).toHaveBeenCalledWith(
      writeId,
      expect.objectContaining({
        targetId: id,
        afterRevision: null,
        outcome: "succeeded",
        response,
      }),
    );
  });

  it("records success if the connection closes after 2xx headers", async () => {
    save.mockReturnValueOnce(undefined);
    const result = await call(...cases[1]);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("Read the item again");
    expect(finish).toHaveBeenCalledWith(
      writeId,
      expect.objectContaining({ outcome: "succeeded", response: null }),
    );
  });

  it("bounds a large committed response and still records success", async () => {
    save.mockReturnValueOnce({ id, code: "x".repeat(1024 * 1024) });
    const result = await call(...cases[1]);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("Narrow the request");
    expect(finish).toHaveBeenCalledWith(
      writeId,
      expect.objectContaining({ outcome: "succeeded", response: null }),
    );
    expect(save).toHaveBeenCalledOnce();
  });
  it.each(["grant", "begin", "recheck", "finish"])(
    "applies the same call deadline to %s",
    async (phase) => {
      const limit = vi
        .spyOn(app.get(InternalOperationDispatch), "timeoutMs", "get")
        .mockReturnValue(100);
      const never = new Promise<never>(() => undefined);
      if (phase === "grant") requireGrant.mockReturnValueOnce(never);
      if (phase === "begin") begin.mockReturnValueOnce(never);
      if (phase === "recheck") requireGrant.mockResolvedValueOnce(grant).mockReturnValueOnce(never);
      if (phase === "finish") finish.mockReturnValueOnce(never);
      try {
        const result = await call(...cases[1]);
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain(
          phase === "finish" ? "Read the item again" : "Check Connected apps",
        );
        expect(save).toHaveBeenCalledTimes(phase === "finish" ? 1 : 0);
      } finally {
        limit.mockRestore();
      }
    },
  );
  it.each([1, 2])("never repeats a mutation after %i finalization failures", async (failures) => {
    for (let i = 0; i < failures; i++) finish.mockRejectedValueOnce(new Error("unavailable"));
    const result = await call(...cases[0]);
    if (failures === 2) expect(JSON.stringify(result.content)).toContain("Do not repeat");
    else expect(result.structuredContent).toEqual({ result: { id, name: "Saved", revision: "2" } });
    expect(finish).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledOnce();
  });

  it.each([
    ["access_lost", 403],
    ["rate_limited", 429],
  ] as const)("preserves the store refusal %s", async (code, status) => {
    begin.mockRejectedValueOnce(new ORPCError(code, { status }));
    const result = await call(...cases[0]);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain(code);
    expect(save).not.toHaveBeenCalled();
  });

  it("releases a reservation when cancelled after the grant check but before send", async () => {
    const dispatch = app.get(InternalOperationDispatch);
    const write: typeof dispatch.write = dispatch.write.bind(dispatch) as typeof dispatch.write;
    const beforeSend = vi
      .spyOn(dispatch, "write")
      .mockImplementationOnce((request, principal, caller) =>
        write(request, principal, { ...caller, signal: AbortSignal.abort() }),
      );
    try {
      const result = await call(...cases[0]);
      expect(result.isError).toBe(true);
      expect(requireGrant).toHaveBeenCalledTimes(2);
      expect(save).not.toHaveBeenCalled();
      expect(finish).toHaveBeenCalledWith(writeId, { outcome: "failed" });
    } finally {
      beforeSend.mockRestore();
    }
  });

  it("keeps an uncertain result pending so the same key cannot insert twice", async () => {
    save.mockImplementationOnce(() => {
      throw new HttpException("Unavailable", 503);
    });
    const result = await call(...cases[0]);
    expect(result.isError).toBe(true);
    expect(begin).toHaveBeenCalledOnce();
    expect(finish).not.toHaveBeenCalled();
  });
});
