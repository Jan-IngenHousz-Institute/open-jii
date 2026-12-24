import { Body, Controller, Get, HttpCode, HttpException, Patch, Post, Res } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { McpModule } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { Test } from "@nestjs/testing";
import { ORPCError } from "@orpc/server";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import type { Response } from "express";
import type { App } from "supertest/types";

import { agentWriteFixture } from "@repo/api/fixtures/agent-write";
import { auth } from "@repo/auth/server";
import { API_POLICY, API_READ, API_WRITE, MCP_SCOPES } from "@repo/mcp/tool-registry";

import { AuthorizationService } from "../../../../../authorization/authorization.service";
import { CanCreateInOrg } from "../../../../../authorization/can-create-in-org.guard";
import { McpCaller } from "../../../../../authorization/mcp-caller";
import { readBindingsProvider } from "../../../../../authorization/native-read-bindings";
import { ExperimentDataTools } from "../../../../../experiments/presentation/experiment-data.tools";
import { ExperimentTools } from "../../../../../experiments/presentation/experiment.tools";
import { FetchTools } from "../../../../../search/presentation/fetch.tools";
import { SearchTools } from "../../../../../search/presentation/search.tools";
import { UserTools } from "../../../../../users/presentation/user.tools";
import { SessionGuard, SkipSessionLookup } from "../../../../guards/session.guard";
import { ApiGrantService } from "../auth/api-grant";
import { McpIdentity } from "../auth/mcp-tokens";
import { McpCalls } from "../calls/mcp-calls";
import { OperationCatalogue } from "../catalogue/operation-catalogue";
import { operationToolName } from "../catalogue/operation-name";
import { MCP_AGENT_WRITES } from "./agent-write.port";
import type { AgentWritePort } from "./agent-write.port";
import { InternalOperationDispatch, OPERATION_LIMITS } from "./internal-operation-dispatch";
import { OperationTools } from "./operation-tools";

afterAll(() => vi.restoreAllMocks());
const userId = crypto.randomUUID();
const grant = {
  userId,
  clientId: crypto.randomUUID(),
  clientName: "Research lab",
  grantId: crypto.randomUUID(),
  grantVersion: 1,
  writePolicyVersion: API_POLICY,
  write: true,
};
const { macro, protocol, draft } = agentWriteFixture(userId);
const id = crypto.randomUUID();
const create = {
  name: "Light",
  visibility: "private",
  organizationId: crypto.randomUUID(),
};

const cases = [
  ["protocols.createProtocol", { ...create, family: protocol.family, code: protocol.code }],
  [
    "macros.createMacro",
    {
      ...create,
      language: macro.language,
      code: macro.code,
      forkedFrom: macro.id,
    },
  ],
  ["workbooks.createWorkbook", { ...create, cells: draft.cells }],
] as const;

const workbook = {
  ...create,
  ...draft,
  id,
  metadata: {},
  description: null,
  revision: "2",
  createdBy: userId,
  createdAt: protocol.createdAt,
  updatedAt: protocol.updatedAt,
};
const save = vi.fn((_body: unknown): unknown => workbook);
const tableSource = vi.fn(() => "store");

@Controller("api/v1")
class WriteRoutes {
  @Get("workbooks/:id")
  read() {
    return { id, name: "sensitive-result" };
  }

  @Get("experiments/:id/tables")
  tables(@Res() response: Response) {
    response.set("x-data-source", tableSource()).json([]);
  }

  @Patch("workbooks/:id")
  update(@Body() body: unknown) {
    return save(body);
  }
  @Post([
    "macros/:id/execute",
    "collaborators/transfer-admin",
    "device-groups/:groupId/credentials/revoke",
  ])
  @HttpCode(200)
  execute(@Body() body: unknown, @Res() response: Response) {
    this.create(body, response);
  }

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

  const begin = vi.fn<AgentWritePort["begin"]>();
  const finish = vi.fn<AgentWritePort["finish"]>();
  const writeId = crypto.randomUUID();
  const writer = crypto.randomUUID();
  const resource = "https://" + crypto.randomUUID() + ".invalid";
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthModule.forRoot({
          auth,
          disableGlobalAuthGuard: true,
          disableControllers: true,
        }),
        McpModule.forRoot({
          name: "write-test",
          version: "1",
          decorators: [SkipSessionLookup()],
          auth: {
            resource,
            authorizationServers: [resource],
            scopesSupported: [MCP_SCOPES.read, API_READ, MCP_SCOPES.write, API_WRITE],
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
                    token === writer
                      ? [MCP_SCOPES.read, API_READ, MCP_SCOPES.write, API_WRITE]
                      : [MCP_SCOPES.read],
                }),
            },
          },
        }),
      ],
      controllers: [WriteRoutes],
      providers: [
        OperationTools,
        OperationCatalogue,
        readBindingsProvider,
        { provide: McpIdentity, useExisting: McpCaller },
        InternalOperationDispatch,
        { provide: APP_GUARD, useClass: SessionGuard },
        {
          provide: AuthorizationService,
          useValue: { isOrgMember: member, can },
        },
        {
          provide: McpCaller,
          useValue: { resolve: () => Promise.resolve({ id: userId }) },
        },
        McpCalls,
        ExperimentDataTools,
        ExperimentTools,
        FetchTools,
        SearchTools,
        UserTools,

        { provide: ApiGrantService, useValue: ApiGrantService.prototype },
        { provide: MCP_AGENT_WRITES, useValue: { begin, finish } },
      ],
    })
      .useMocker((token) => (token === OPERATION_LIMITS ? undefined : {}))
      .compile();
    app = module.createNestApplication();
    await app.init();
    app.get(OperationCatalogue).initialize();
    vi.spyOn(ApiGrantService.prototype, "require").mockResolvedValue(grant);
    await app.get(McpCalls).install(app.get(OperationTools), vi.fn());
    client = await connectMcpClient(app, { token: writer });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: userId },
    } as Awaited<ReturnType<typeof auth.api.getSession>>);
    member.mockResolvedValue(true);
    can.mockResolvedValue({ allow: true });
    vi.spyOn(ApiGrantService.prototype, "require").mockResolvedValue(grant);
    begin.mockResolvedValue({ writeId });
  });
  afterAll(async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
    await client.close();
    await app.close();
  });

  const call = (name: string, input: Record<string, unknown>) =>
    client.callTool({ name: "call_operation", arguments: { name, input } });

  it("scopes the compatibility tool's write warnings to the writer's own listing", async () => {
    const hints = async (session: typeof client) =>
      (await session.listTools()).tools.find((t) => t.name === "call_operation")?.annotations;
    const reader = await connectMcpClient(app, { token: "reader" });
    try {
      await expect(hints(client)).resolves.toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      });
      await expect(hints(reader)).resolves.toMatchObject({ readOnlyHint: true });
      await expect(hints(client)).resolves.toMatchObject({ readOnlyHint: false });
    } finally {
      await reader.close();
    }
  });

  it.each([
    ["idempotency_conflict", "idempotency_conflict"],
    ["access_lost", "access_lost"],
    ["INTERNAL_SERVER_ERROR", "store_error"],
  ])("returns safe guidance for %s before a write is sent", async (code, reason) => {
    begin.mockRejectedValueOnce(new ORPCError(code, { message: "private database detail" }));
    const [name, input] = cases[2];
    const error = await client.callTool({
      name: "call_operation",
      arguments: { name, input, idempotencyKey: crypto.randomUUID() },
    });
    expect(error.isError).toBe(true);
    expect(JSON.stringify(error.content)).toContain(reason);
    expect(JSON.stringify(error)).not.toContain("private database detail");
    expect(save).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
  });

  it("refuses an unpaired surrogate before reserving a retry key", async () => {
    const [name, input] = cases[2];
    const error = await call(name, { ...input, name: "private-\ud800" });
    expect(error.isError).toBe(true);
    expect(JSON.stringify(error.content)).toContain("Invalid input at name");
    expect(JSON.stringify(error)).not.toContain("private-");
    expect(begin).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  it.each(cases)(
    "passes the authenticated actor through the native create guard for %s",
    async (name, input) => {
      const expected =
        name === "macros.createMacro"
          ? macro
          : name === "protocols.createProtocol"
            ? protocol
            : workbook;
      save.mockReturnValueOnce(expected);
      const result = await call(name, input);
      expect(result.structuredContent).toEqual({ result: expected });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(save).toHaveBeenCalledWith(input);
      expect(member).toHaveBeenCalledWith(userId, input.organizationId);
      expect(begin).toHaveBeenCalledOnce();
      expect(begin.mock.calls[0][0]).toMatchObject({
        operation: name,
        grantId: grant.grantId,
        grantVersion: grant.grantVersion,
        userId,
        clientId: grant.clientId,
      });
      expect(finish).toHaveBeenCalledWith(writeId, {
        outcome: "succeeded",
      });
    },
  );
  it.each(cases)("refuses an unauthorized organization for %s", async (name, input) => {
    member.mockResolvedValue(false);
    expect((await call(name, input)).isError).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith(writeId, { outcome: "failed" });
  });
  it("records the handler's own 403 as failed, without its text", async () => {
    save.mockImplementationOnce(() => {
      throw new HttpException("You cannot create resources in this organization", 403);
    });
    const error = await call(...cases[2]);
    expect(error.content).toMatchObject([{ text: "Forbidden. The change was refused." }]);
    expect(save).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledExactlyOnceWith(writeId, { outcome: "failed" });
  });

  it("rechecks authorization after reservation and before dispatch", async () => {
    begin.mockImplementationOnce(() => {
      vi.spyOn(ApiGrantService.prototype, "require").mockResolvedValue({ ...grant, write: false });
      return Promise.resolve({ writeId });
    });
    expect((await call(...cases[2])).isError).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledWith(writeId, { outcome: "failed", notSent: true });
  });
  it("does not reserve writes under a mismatched account", async () => {
    vi.spyOn(ApiGrantService.prototype, "require").mockResolvedValue({
      ...grant,
      userId: crypto.randomUUID(),
    });
    expect((await call(...cases[2])).isError).toBe(true);
    expect(begin).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  it("uses the compatibility retry key only for reservation", async () => {
    const [name, input] = cases[2];
    const idempotencyKey = crypto.randomUUID();
    const result = await client.callTool({
      name: "call_operation",
      arguments: { name, input, idempotencyKey },
    });
    expect(result.isError).not.toBe(true);
    expect(begin.mock.calls[0][0]).toMatchObject({ operation: name, idempotencyKey });
    expect(save).toHaveBeenCalledWith(input);
    expect(save).toHaveBeenCalledOnce();
  });
  it("leaves a lost receipt uncertain without dispatching the mutation twice", async () => {
    finish.mockRejectedValueOnce(new HttpException("receipt unavailable", 503));
    expect((await call(...cases[2])).isError).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
  });
  it("does not send invalid document input", async () => {
    const result = await call("workbooks.createWorkbook", { name: 42 });
    expect(result.isError).toBe(true);
    expect(begin).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  describe.each(["direct", "compatibility"])("%s response validation", (path) => {
    const invoke = (name: string, input: Record<string, unknown>) =>
      path === "direct"
        ? client.callTool({ name: operationToolName(name), arguments: input })
        : call(name, input);

    it.each([undefined, { macro_id: id, success: "private-marker" }])(
      "leaves the outcome unknown when the HTTP 200 result is unavailable or invalid (%j)",
      async (reply) => {
        save.mockReturnValueOnce(reply);
        const error = await invoke("macros.executeMacro", { id, data: { sample: [] } });
        expect(error.isError).toBe(true);
        expect(JSON.stringify(error.content)).toContain("outcome unknown");
        expect(JSON.stringify(error.content)).toContain("Do not repeat");
        expect(JSON.stringify(error)).not.toMatch(/Saved|private-marker/);
        expect(save).toHaveBeenCalledOnce();
        expect(finish).not.toHaveBeenCalled();
      },
    );

    it("accepts an empty group only when the caller selected all members", async () => {
      const operation = "iot.revokeIotDeviceGroupCredentials";
      save.mockReturnValueOnce({ devices: [] }).mockReturnValueOnce({ devices: [] });
      const result = await invoke(operation, { groupId: id });
      expect(result.structuredContent).toMatchObject({ result: { devices: [] } });
      expect(finish).toHaveBeenCalledWith(writeId, { outcome: "succeeded" });
      const missing = await invoke(operation, { groupId: id, deviceIds: [userId] });
      expect(missing.isError).toBe(true);
      expect(JSON.stringify(missing.content)).toContain("outcome unknown");
      expect(finish).toHaveBeenCalledOnce();
    });

    const transfers = [id, crypto.randomUUID()].map((resourceId) => ({
      resourceType: "workbook",
      resourceId,
      targetUserId: userId,
    }));
    it.each(["succeeded", "partial", "failed"])(
      "records a %s batch without changing its results",
      async (outcome) => {
        const results = transfers.map(({ resourceId, resourceType }, index) => ({
          resourceId,
          resourceType,
          success: outcome === "succeeded" || (outcome === "partial" && index === 0),
        }));
        save.mockReturnValueOnce({ results });
        const result = await invoke("sharing.transferResourceAdmin", { transfers });
        expect(result.structuredContent).toMatchObject({ result: { results } });
        expect(finish).toHaveBeenCalledWith(writeId, { outcome });
      },
    );
    it.each([
      undefined,
      { results: [] },
      { results: [{ ...transfers[0], success: false, error: "x".repeat(1024 * 1024) }] },
    ])("keeps unavailable batch results uncertain (%#)", async (receipt) => {
      save.mockReturnValueOnce(receipt);
      const error = await invoke("sharing.transferResourceAdmin", { transfers });
      expect(error.isError).toBe(true);
      expect(JSON.stringify(error.content)).toContain("outcome unknown");
      expect(JSON.stringify(error.content)).toContain("Do not repeat");
      expect(finish).not.toHaveBeenCalled();
      expect(save).toHaveBeenCalledOnce();
    });
    it("warns against repeating a write after a lost connection before headers", async () => {
      const send = vi
        .spyOn(app.get(InternalOperationDispatch), "execute")
        .mockImplementationOnce((_request, _principal, caller) => {
          caller.onSend?.();
          return Promise.reject(new Error("private socket failure"));
        });
      try {
        const error = await invoke(...cases[2]);
        expect(JSON.stringify(error.content)).toContain("outcome unknown");
        expect(JSON.stringify(error.content)).toContain("Do not repeat");
        expect(JSON.stringify(error)).not.toContain("private socket");
        expect(send).toHaveBeenCalledOnce();
        expect(finish).not.toHaveBeenCalled();
      } finally {
        send.mockRestore();
      }
    });
    it("warns against repeating a confirmed write if storing activity failed", async () => {
      finish.mockRejectedValueOnce(new Error("private storage failure"));
      const error = await invoke(...cases[2]);
      expect(error.isError).toBe(true);
      expect(JSON.stringify(error.content)).toContain("Saved");
      expect(JSON.stringify(error.content)).toContain("Do not repeat");
      expect(JSON.stringify(error)).not.toContain("private storage");
      expect(save).toHaveBeenCalledOnce();
      expect(finish).toHaveBeenCalledOnce();
    });

    it("records a validated success result", async () => {
      save.mockReturnValueOnce({ macro_id: id, success: true });
      const result = await invoke("macros.executeMacro", { id, data: { sample: [] } });
      expect(result.isError).not.toBe(true);
      expect(finish).toHaveBeenCalledWith(writeId, { outcome: "succeeded" });
    });

    it.each(["42", undefined, "private-value", "0", "1".repeat(129)])(
      "reports only a valid stale revision (%s)",
      async (currentRevision) => {
        save.mockImplementationOnce(() => {
          throw new HttpException(
            {
              code: "stale_source",
              message: "private-message",
              data: { currentRevision, provider: "private-provider" },
            },
            409,
          );
        });
        const error = await invoke("workbooks.updateWorkbook", {
          id,
          name: "Updated",
          expectedRevision: "1",
        });
        expect(error.isError).toBe(true);
        const expected = {
          code: "stale_source",
          ...(currentRevision === "42" && { currentRevision }),
        };
        const text = JSON.stringify(error.content);
        expect(text).toContain("stale_source");
        expect(text.includes("currentRevision")).toBe(currentRevision === "42");
        if (currentRevision === "42") expect(text).toContain("42");
        if (path === "compatibility")
          expect(error.structuredContent).toEqual(currentRevision === "42" ? expected : undefined);
        expect(JSON.stringify(error)).not.toContain("private-");
        expect(finish).toHaveBeenCalledWith(writeId, { outcome: "failed" });
      },
    );
    it("refuses an incomplete read without disclosing its content", async () => {
      const result = await invoke("workbooks.getWorkbook", { id });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain("sensitive-result");
    });
    it("validates the declared headers even when it omits them from the result", async () => {
      tableSource.mockReturnValueOnce("private-value");
      const result = await invoke("experiments.getExperimentTables", { id });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain("private-value");
      expect((await invoke("experiments.getExperimentTables", { id })).structuredContent).toEqual(
        path === "direct"
          ? { status: 200, headers: { "x-data-source": "store" }, result: [] }
          : { result: [] },
      );
    });
    it("withholds an invalid response after a confirmed write without inviting a second dispatch", async () => {
      save.mockReturnValueOnce({ id, name: "sensitive-result", revision: "2" });
      const error = await invoke(...cases[2]);
      expect(error.isError).toBe(true);
      expect(JSON.stringify(error)).not.toContain("sensitive-result");
      expect(JSON.stringify(error.content)).toContain("Saved");
      expect(JSON.stringify(error.content)).toContain("Do not repeat");
      expect(finish).toHaveBeenCalledWith(writeId, { outcome: "succeeded" });
      expect(save).toHaveBeenCalledOnce();
    });
  });
  it("leaves an uncertain direct write pending and warns against repeating it", async () => {
    save.mockImplementationOnce(() => {
      throw new HttpException("Unavailable", 503);
    });
    const [name, input] = cases[2];
    const error = await client.callTool({
      name: operationToolName(name),
      arguments: input,
    });
    expect(error.isError).toBe(true);
    expect(JSON.stringify(error.content)).toContain("Do not repeat");
    expect(save).toHaveBeenCalledOnce();
    expect(finish).not.toHaveBeenCalled();
  });

  it("records success if the connection closes after 2xx headers", async () => {
    save.mockReturnValueOnce(undefined);
    const result = await call(...cases[1]);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("Read the item again");
    expect(finish).toHaveBeenCalledWith(writeId, expect.objectContaining({ outcome: "succeeded" }));
  });

  it("bounds a large committed response and still records success", async () => {
    save.mockReturnValueOnce({ id, code: "x".repeat(1024 * 1024) });
    const result = await call(...cases[1]);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("Narrow the request");
    expect(finish).toHaveBeenCalledWith(writeId, expect.objectContaining({ outcome: "succeeded" }));
    expect(save).toHaveBeenCalledOnce();
  });
});
