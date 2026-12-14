import {
  Body,
  Controller,
  Get,
  Injectable,
  Query,
  HttpException,
  Param,
  Patch,
  Post,
  Put,
} from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { McpModule, Resource } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { Test } from "@nestjs/testing";
import { ORPCError } from "@orpc/server";
import { AuthModule, Session } from "@thallesp/nestjs-better-auth";
import request from "supertest";
import type { App } from "supertest/types";

import type * as ApiModule from "@repo/api/contract";
import { agentChangeFixture } from "@repo/api/fixtures/agent-change";
import { auth } from "@repo/auth/server";
import { MCP_SCOPES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { AuthorizationService } from "../authorization/authorization.service";
import { CanAccess } from "../authorization/can-access.decorator";
import { CanCreateInOrg } from "../authorization/can-create-in-org.guard";
import { SessionGuard, SkipSessionLookup } from "../common/guards/session.guard";
import { InternalOperationDispatch } from "./internal-operation-dispatch";
import { McpCaller } from "./mcp-caller";
import { McpCalls } from "./mcp-calls";
import type * as Catalogue from "./operation-catalogue";
import { READ_POSTS, WRITE_OPERATIONS } from "./operation-catalogue";
import { OperationTools, MCP_WRITE_GRANT, MCP_CHANGE_STORE } from "./operation-tools";
import type { McpChangeStore } from "./operation-tools";

vi.mock("@repo/api/contract", async (importOriginal) => {
  const { contract } = await importOriginal<typeof ApiModule>();
  const { oc } = await import("@orpc/contract");
  const { z } = await import("zod");
  const validateProtocolJson = oc
    .route({ method: "POST", path: "/api/v1/protocols/validate" })
    .input(z.strictObject({ code: z.unknown() }));
  return { contract: { ...contract, protocols: { ...contract.protocols, validateProtocolJson } } };
});
vi.mock("./operation-catalogue", async (importOriginal) => {
  const catalogue = await importOriginal<typeof Catalogue>();
  return {
    ...catalogue,
    READ_POSTS: [
      catalogue.enrolReadPost("protocols", "validateProtocolJson", "Validate protocol JSON"),
    ],
  };
});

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

const save = vi.fn((_body: unknown): unknown => ({ id, name: "Saved", revision: "2" }));

@Injectable()
class FixtureResource {
  @Resource({ uri: "fixture://report" })
  report() {
    return "fixture";
  }
}

@Controller("api/v1")
class WriteRoutes {
  @Get("agent-changes/workbooks/:workbookId/run-results")
  report(
    @Session() session: { user: { id: string } },
    @Param("workbookId") workbookId: string,
    @Query("runId") runId?: string,
  ) {
    if (workbookId !== success.workbookId) throw new HttpException("No run", 404);
    return { ranBy: session.user.id, workbookId, runId };
  }

  @Post("protocols/validate")
  validate(@Body() body: { code: unknown }, @Session() session: { user: { id: string } }) {
    return { userId: session.user.id, code: body.code };
  }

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
        FixtureResource,
        { provide: MCP_WRITE_GRANT, useValue: requireGrant },
        { provide: MCP_CHANGE_STORE, useValue: { begin, finish } },
      ],
    }).compile();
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
  it.each(cases)("matches HTTP input and refusals for %s", async (name, input) => {
    const operation = WRITE_OPERATIONS.find((op) => op.name === name);
    if (!operation) throw new Error(name);
    const { request: encoded } = await operation.request(input);
    const method = encoded.method.toLowerCase() as "post" | "patch" | "put";
    const web = () =>
      request(app.getHttpServer())[method](encoded.path).type("json").send(encoded.body);
    const response = await web();
    expect(response.status).toBeLessThan(300);
    expect((await call(name, input)).structuredContent).toMatchObject({
      result: { id, outcome: "succeeded" },
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
    member.mockResolvedValue(false);
    can.mockResolvedValue({ allow: false });
    expect((await web()).status).toBe(403);
    expect((await call(name, input)).isError).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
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
      }),
    );
    const request = begin.mock.calls[0][0];
    expect(request).not.toHaveProperty("input");
    expect(request.requestId).toBeTruthy();
    expect(request.requestHash).toMatch(/^[a-f0-9]{64}$/);
    expect(save).toHaveBeenCalledWith(
      Object.fromEntries(
        Object.entries(input).filter(([key]) => key !== "id" && key !== "idempotencyKey"),
      ),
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
  it("returns only the compact receipt on a keyed retry", async () => {
    await call(...cases[0]);
    expect(begin).toHaveBeenCalledWith(
      expect.objectContaining({ operation: cases[0][0], idempotencyKey: create.idempotencyKey }),
    );
    const summary = { id, name: "Saved", revision: "2", outcome: "succeeded" };
    begin.mockResolvedValueOnce({
      replayed: true,
      response: { ...summary, code: macro.code, cells: draft.cells },
    });
    expect((await call(...cases[0])).structuredContent).toEqual({ result: summary });
    expect(save).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
  });
  it("names idempotency and stale revision conflicts", async () => {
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
    "advertises the same pair with authorization-specific annotations for %s",
    async (era) => {
      const read = await connectMcpClient(app, { era, token: crypto.randomUUID() });
      const write = await connectMcpClient(app, { era, token: writer });
      const annotations = async (connection: typeof client) => {
        const { tools } = await connection.listTools();
        expect(tools.map(({ name }) => name).sort()).toEqual(["call_operation", "find_operation"]);
        expect(tools.find(({ name }) => name === "find_operation")?.annotations).toEqual(
          TOOL_REGISTRY.find_operation.annotations,
        );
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
    const receipt = {
      id,
      name: "Saved",
      revision: null,
      outcome: "succeeded",
    };
    expect(result.structuredContent).toEqual({ result: receipt });
    expect(finish).toHaveBeenCalledWith(
      writeId,
      expect.objectContaining({
        targetId: id,
        afterRevision: null,
        outcome: "succeeded",
        response: receipt,
      }),
    );
  });

  it("finishes a publication larger than the read limit", async () => {
    save.mockReturnValueOnce({ id: versionId, cells: "x".repeat(1024 * 1024 + 1) });
    const result = await call(...cases[6]);
    expect(result.structuredContent).toMatchObject({
      result: {
        id,
        revision: "1",
        outcome: "succeeded",
      },
    });
    expect(JSON.stringify(result.structuredContent).length).toBeLessThan(256);
    expect(finish).toHaveBeenCalledWith(
      writeId,
      expect.objectContaining({ targetId: id, afterRevision: "1", outcome: "succeeded" }),
    );
  });

  it.each([1, 2])("never repeats a mutation after %i finalization failures", async (failures) => {
    for (let i = 0; i < failures; i++) finish.mockRejectedValueOnce(new Error("unavailable"));
    const result = await call(...cases[0]);
    expect(result.structuredContent).toMatchObject({ result: { id, outcome: "succeeded" } });
    if (failures === 2) expect(result.structuredContent).toHaveProperty("result.warning");
    else expect(result.structuredContent).not.toHaveProperty("result.warning");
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

  it("keeps an uncertain result pending so the same key cannot insert twice", async () => {
    save.mockImplementationOnce(() => {
      throw new HttpException("Unavailable", 503);
    });
    const result = await call(...cases[0]);
    expect(result.isError).toBe(true);
    expect(begin).toHaveBeenCalledOnce();
    expect(finish).not.toHaveBeenCalled();
  });

  it("passes deeply nested JSON to the validator without query encoding", () => {
    let code: unknown = 1;
    for (let i = 0; i < 10000; i++) code = [code];
    const validation = READ_POSTS[0].request({ code });
    expect(validation.body).toBe(JSON.stringify({ code }));
    expect(validation.path).toBe("/api/v1/protocols/validate");
  });

  it("discovers and dispatches a read-only POST with no write grant or reservation", async () => {
    const read = await connectMcpClient(app, { token: crypto.randomUUID() });
    const name = "protocols.validateProtocolJson";
    try {
      const match = await read.callTool({ name: "find_operation", arguments: { query: name } });
      expect(match.structuredContent).toMatchObject({ operations: [{ name }] });
      expect(match.structuredContent).not.toHaveProperty("operations.0.requiredScope");
      const input = { code: [{ light: [1, 2] }] };
      const validation = await read.callTool({
        name: "call_operation",
        arguments: { name, input },
      });
      expect(validation.structuredContent).toEqual({ result: { userId, ...input } });
      const invalid = await read.callTool({
        name: "call_operation",
        arguments: { name, input: { ...input, idempotencyKey: crypto.randomUUID() } },
      });
      expect(invalid.isError).toBe(true);
      expect(requireGrant).not.toHaveBeenCalled();
      expect(begin).not.toHaveBeenCalled();
      expect(finish).not.toHaveBeenCalled();
    } finally {
      await read.close();
    }
  });

  it("reads a connected run as the researcher over the guarded route", async () => {
    const name = "agentChanges.getRunResult";
    const read = await connectMcpClient(app, { token: crypto.randomUUID() });
    try {
      const find = await read.callTool({ name: "find_operation", arguments: { query: name } });
      expect(find.structuredContent).toMatchObject({ operations: [{ name }] });
      const input = { workbookId: success.workbookId, runId: success.runId };
      const result = await read.callTool({ name: "call_operation", arguments: { name, input } });
      const web = (workbookId: string) =>
        request(app.getHttpServer())
          .get(`/api/v1/agent-changes/workbooks/${workbookId}/run-results`)
          .query({ runId: input.runId });
      const answer = await web(input.workbookId).expect(200);
      expect(answer.body).toEqual({ ranBy: userId, ...input });
      expect(result.structuredContent).toEqual({ result: answer.body as unknown });
      const missing = crypto.randomUUID();
      await web(missing).expect(404);
      expect((await call(name, { workbookId: missing })).isError).toBe(true);
      expect((await call(name, { ...input, ranBy: crypto.randomUUID() })).isError).toBe(true);
      expect(begin).not.toHaveBeenCalled();
    } finally {
      await read.close();
    }
  });
});
