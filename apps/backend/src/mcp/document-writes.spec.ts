import type { INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { McpModule } from "@nestjs/mcp";
import { Test } from "@nestjs/testing";
import { ThrottlerModule } from "@nestjs/throttler";
import { ORPCError, ORPCModule } from "@orpc/nest";
import { experimental_RethrowHandlerPlugin as RethrowHandlerPlugin } from "@orpc/server/plugins";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import request from "supertest";
import type { App } from "supertest/types";
import { z } from "zod";

import { agentChangeFixture } from "@repo/api/fixtures/agent-change";
import { mcpIssuer, mcpResource } from "@repo/auth/mcp";
import { auth } from "@repo/auth/server";
import { MCP_SCOPES } from "@repo/mcp/tool-registry";

import { AuthorizationService } from "../authorization/authorization.service";
import { SessionGuard, SkipSessionLookup } from "../common/guards/session.guard";
import { AppError, failure, success } from "../common/utils/fp-utils";
import { MacroController } from "../macros/presentation/macro.controller";
import { ProtocolController } from "../protocols/presentation/protocol.controller";
import { FetchTools } from "../search/presentation/fetch.tools";
import { WorkbookController } from "../workbooks/presentation/workbook.controller";
import { BetterAuthTokenVerifier } from "./better-auth-token.verifier";
import { InternalOperationDispatch, OPERATION_LIMITS } from "./internal-operation-dispatch";
import { McpCaller } from "./mcp-caller";
import { McpCalls } from "./mcp-calls";
import { OperationTools } from "./operation-tools";
import { connectWriteClient } from "./test-write-client";

const user = { id: crypto.randomUUID() };
const { macro, protocol, draft, failure: failedRun } = agentChangeFixture(user.id);
const common = { organizationId: macro.organizationId, visibility: "private" };
const workbook = {
  ...common,
  id: failedRun.workbookId,
  name: "Trial",
  ...draft,
  metadata: {},
  description: null,
  createdBy: user.id,
  createdAt: macro.createdAt,
  updatedAt: macro.updatedAt,
};
const creates = [
  {
    name: "protocols.createProtocol",
    path: "/api/v1/protocols",
    input: { ...common, name: protocol.name, family: protocol.family, code: protocol.code },
    output: protocol,
  },
  {
    name: "macros.createMacro",
    path: "/api/v1/macros",
    input: { ...common, name: macro.name, language: macro.language, code: macro.code },
    output: macro,
  },
  {
    name: "workbooks.createWorkbook",
    path: "/api/v1/workbooks",
    input: { ...common, name: workbook.name, cells: draft.cells },
    output: workbook,
  },
];

describe("web and MCP creates through the document controllers", () => {
  let app: INestApplication<App>;
  let connection: Awaited<ReturnType<typeof connectWriteClient>>;
  const member = vi.fn();
  const execute = vi.fn();
  beforeAll(async () => {
    const verifier = new BetterAuthTokenVerifier();
    const module = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
        AuthModule.forRoot({ auth, disableGlobalAuthGuard: true, disableControllers: true }),
        ORPCModule.forRoot({
          plugins: [new RethrowHandlerPlugin({ filter: (error) => !(error instanceof ORPCError) })],
        }),
        McpModule.forRoot({
          name: "document-test",
          version: "1",
          decorators: [SkipSessionLookup()],
          auth: {
            verifier,
            resource: mcpResource,
            authorizationServers: [mcpIssuer],
            scopesSupported: [MCP_SCOPES.read, MCP_SCOPES.write],
            requiredScopes: [MCP_SCOPES.read],
          },
        }),
      ],
      controllers: [ProtocolController, MacroController, WorkbookController],
      providers: [
        OperationTools,
        InternalOperationDispatch,
        McpCalls,
        FetchTools,
        { provide: APP_GUARD, useClass: SessionGuard },
        { provide: AuthorizationService, useValue: { isOrgMember: member } },
        { provide: BetterAuthTokenVerifier, useValue: verifier },
        { provide: McpCaller, useValue: { resolve: () => Promise.resolve(user) } },
      ],
    })
      .useMocker((token) =>
        token === OPERATION_LIMITS
          ? undefined
          : { execute, isFeatureFlagEnabled: () => Promise.resolve(false) },
      )
      .compile();
    app = module.createNestApplication();
    await app.init();
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    connection = await connectWriteClient(app, user.id);
    member.mockResolvedValue(true);
    vi.mocked(auth.api.getSession).mockResolvedValue({ user } as Awaited<
      ReturnType<typeof auth.api.getSession>
    >);
  });
  afterEach(async () => {
    await connection.close();
  });
  afterAll(async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
    await app.close();
  });
  const call = (name: string, input: Record<string, unknown>) =>
    connection.client.callTool({
      name: "call_operation",
      arguments: { name, input, idempotencyKey: crypto.randomUUID() },
    });
  it.each(creates)("returns the web answer for $name", async ({ name, path, input, output }) => {
    execute.mockResolvedValue(success(output));
    const web = await request(app.getHttpServer()).post(path).send(input);
    expect(web.status, web.text).toBe(201);
    const agent = await call(name, input);
    expect(agent.structuredContent, JSON.stringify(agent.content)).toEqual({
      result: web.body as unknown,
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
    expect(connection.finish.mock.calls[0][1]).toMatchObject({
      outcome: "succeeded",
      response: web.body as unknown,
    });
  });
  it.each(creates)("keeps the web membership refusal for $name", async ({ name, path, input }) => {
    member.mockResolvedValue(false);
    const web = await request(app.getHttpServer()).post(path).send(input).expect(403);
    const agent = await call(name, input);
    expect(agent.isError).toBe(true);
    expect(JSON.stringify(agent.content)).toContain(
      z.object({ message: z.string() }).parse(web.body).message,
    );
    expect(member.mock.calls[0]).toEqual(member.mock.calls[1]);
    expect(execute).not.toHaveBeenCalled();
  });
  it.each(creates)("keeps the web business refusal for $name", async ({ name, path, input }) => {
    execute.mockResolvedValue(failure(AppError.badRequest("Invalid source")));
    const web = await request(app.getHttpServer()).post(path).send(input).expect(400);
    const agent = await call(name, input);
    expect(agent.isError).toBe(true);
    expect(JSON.stringify(agent.content)).toContain(
      z.object({ message: z.string() }).parse(web.body).message,
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
  });
});
