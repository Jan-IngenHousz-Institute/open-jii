import { Body, Controller, HttpException, Param, Patch, Post, Put } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { McpModule } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { Test } from "@nestjs/testing";
import { ORPCError } from "@orpc/server";
import { AuthModule } from "@thallesp/nestjs-better-auth";

import { agentChangeFixture } from "@repo/api/fixtures/agent-change";
import { auth } from "@repo/auth/server";
import { MCP_SCOPES } from "@repo/mcp/tool-registry";

import { AuthorizationService } from "../authorization/authorization.service";
import { CanAccess } from "../authorization/can-access.decorator";
import { CanCreateInOrg } from "../authorization/can-create-in-org.guard";
import { SessionGuard, SkipSessionLookup } from "../common/guards/session.guard";
import { InternalOperationDispatch } from "./internal-operation-dispatch";
import { McpCaller } from "./mcp-caller";
import { McpCalls } from "./mcp-calls";
import { WRITE_OPERATIONS } from "./operation-catalogue";
import { OperationTools } from "./operation-tools";
import type { McpChangeStore } from "./operation-tools";

const userId = crypto.randomUUID();
const grant = {
  userId,
  clientId: crypto.randomUUID(),
  clientName: "Research lab",
  grantId: crypto.randomUUID(),
};
const { macro, protocol, draft, success } = agentChangeFixture(userId);
const id = crypto.randomUUID();
const versionId = crypto.randomUUID();
const create = {
  name: "Light",
  visibility: "private",
  organizationId: crypto.randomUUID(),
  idempotencyKey: crypto.randomUUID(),
};
const edit = { id, expectedRevision: "1", name: "New name" };
const cases = [
  ["protocols.createProtocol", { ...create, family: protocol.family, code: protocol.code }],
  ["protocols.updateProtocol", edit],
  [
    "macros.createMacro",
    { ...create, language: macro.language, code: macro.code, forkedFrom: macro.id },
  ],
  ["macros.updateMacro", { ...edit, code: macro.code }],
  ["workbooks.createWorkbook", { ...create, cells: draft.cells }],
  ["workbooks.updateWorkbook", { ...edit, cells: draft.cells }],
  [
    "workbooks.publishWorkbookVersion",
    { id, expectedRevision: "1", idempotencyKey: crypto.randomUUID() },
  ],
  ["experiments.setWorkbookVersion", { id, expectedVersionId: crypto.randomUUID(), versionId }],
] as const;

const save = vi.fn((_body: unknown) => ({ id, name: "Saved", revision: "2" }));

@Controller("api/v1")
class WriteRoutes {
  @Post(["protocols", "macros", "workbooks"])
  @CanCreateInOrg()
  create(@Body() body: unknown) {
    return save(body);
  }

  @Patch("protocols/:id")
  @CanAccess({ resource: "protocol", action: "update" })
  protocol(@Body() body: unknown) {
    return save(body);
  }

  @Patch("workbooks/:id")
  @CanAccess({ resource: "workbook", action: "update" })
  update(@Body() body: unknown) {
    return save(body);
  }

  @Put("macros/:id")
  @CanAccess({ resource: "macro", action: "update" })
  macro(@Body() body: unknown) {
    return save(body);
  }

  @Post("workbooks/:id/versions")
  @CanAccess({ resource: "workbook", action: "update" })
  publish(@Body() body: unknown) {
    return save(body);
  }

  @Post("experiments/:id/workbook/version")
  @CanAccess({ resource: "experiment", action: "manage" })
  pin(@Param("id") id: string, @Body() body: { versionId: string }) {
    save(body);
    return { id, workbookVersionId: body.versionId };
  }
}

describe("direct MCP writes through the HTTP guards", () => {
  let app: INestApplication;
  let client: Awaited<ReturnType<typeof connectMcpClient>>;
  const member = vi.fn();
  const can = vi.fn();
  const requireGrant = vi.fn();
  const begin = vi.fn<McpChangeStore["begin"]>();
  const finish = vi.fn<McpChangeStore["finish"]>();
  const getRunResult = vi.fn<McpChangeStore["getRunResult"]>();
  const writeId = crypto.randomUUID();
  const writer = crypto.randomUUID();
  const resource = "https://" + crypto.randomUUID() + ".invalid";
  beforeAll(async () => {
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
        { provide: McpCalls, useValue: { nameOperation: vi.fn() } },
        { provide: "MCP_WRITE_GRANT", useValue: requireGrant },
        { provide: "MCP_CHANGE_STORE", useValue: { begin, finish, getRunResult } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    client = await connectMcpClient(app, { token: writer });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    member.mockResolvedValue(true);
    can.mockResolvedValue({ allow: true });
    requireGrant.mockResolvedValue(grant);
    begin.mockResolvedValue({ replayed: false, writeId });
  });
  afterAll(async () => {
    await client.close();
    await app.close();
  });
  const call = (name: string, input: unknown) =>
    client.callTool({ name: "call_operation", arguments: { name, input } });
  it("only exposes explicitly enrolled operations to a connection with write scope", async () => {
    expect(WRITE_OPERATIONS.map((op) => op.name)).toEqual(cases.map(([name]) => name));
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
            arguments: { name: cases[0][0], input: cases[0][1] },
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
    expect(requireGrant).toHaveBeenCalledOnce();
    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({ userId, clientId: grant.clientId, operation: name, input }),
    );
    expect(save).toHaveBeenCalledWith(
      Object.fromEntries(Object.entries(input).filter(([key]) => key !== "id")),
    );
    if ("organizationId" in input)
      expect(member).toHaveBeenCalledWith(userId, input.organizationId);
    else expect(can).toHaveBeenCalledWith(userId, expect.objectContaining({ resourceId: id }));
    expect(finish).toHaveBeenCalledWith(
      writeId,
      expect.objectContaining({
        outcome: "succeeded",
        targetId: id,
        afterRevision:
          name === "experiments.setWorkbookVersion"
            ? versionId
            : name === "workbooks.publishWorkbookVersion"
              ? "1"
              : "2",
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
  it("requires a revision or a create key, rejects invalid source and never accepts execution or deletion", async () => {
    for (const [name, input] of [
      ["macros.updateMacro", { id, name: "Change" }],
      ["macros.updateMacro", { ...edit, code: Buffer.from([255]).toString("base64") }],
      ["workbooks.createWorkbook", { name: "Missing key", visibility: "public" }],
      ["macros.executeMacro", { id }],
      ["macros.executeMacroInline", {}],
      ["workbooks.deleteWorkbook", { id }],
    ] as const)
      expect((await call(name, input)).isError).toBe(true);
    expect(begin).not.toHaveBeenCalled();
  });
  it("shares the audited path across the save tools and returns the original keyed result", async () => {
    for (const [name, index] of [
      ["save_macro", 2],
      ["save_protocol", 0],
      ["save_workbook", 4],
    ] as const) {
      const [operation, input] = cases[index];
      const result = await client.callTool({ name, arguments: { input } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(begin).toHaveBeenLastCalledWith(
        expect.objectContaining({ operation, idempotencyKey: create.idempotencyKey }),
      );
    }
    begin.mockResolvedValueOnce({ replayed: true, response: { id } });
    expect((await call(...cases[0])).structuredContent).toEqual({ result: { id } });
    expect(save).toHaveBeenCalledTimes(3);
    expect(finish).toHaveBeenCalledTimes(3);
  });
  it("names idempotency and stale revision conflicts", async () => {
    begin.mockRejectedValueOnce(new ORPCError("idempotency_conflict", { status: 409 }));
    expect(JSON.stringify((await call(...cases[0])).content)).toContain("idempotency_conflict");
    save.mockImplementationOnce(() => {
      throw new HttpException({ code: "stale_source", message: "stale" }, 409);
    });
    expect(JSON.stringify((await call(...cases[1])).content)).toContain("stale_source: Refresh");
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

  it("reads a run for the resolved researcher without dispatching a write", async () => {
    const input = { workbookId: success.workbookId };
    getRunResult.mockResolvedValueOnce({
      report: success,
      ranBy: userId,
      organizationId: id,
      visibility: "private",
      recordedAt: success.finishedAt,
      expiresAt: "2026-01-08T10:01:20.000Z",
    });
    const result = await client.callTool({ name: "get_workbook_run_result", arguments: input });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    expect(getRunResult).toHaveBeenCalledWith(userId, input);
    expect(begin).not.toHaveBeenCalled();
  });
});
