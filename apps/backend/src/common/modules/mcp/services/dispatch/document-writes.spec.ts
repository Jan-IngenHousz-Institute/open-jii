import type { INestApplication } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { McpModule } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { Test } from "@nestjs/testing";
import { ThrottlerModule } from "@nestjs/throttler";
import { ORPCModule } from "@orpc/nest";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import request from "supertest";
import type { App } from "supertest/types";

import { agentWriteFixture } from "@repo/api/fixtures/agent-write";
import { mcpIssuer, mcpResource } from "@repo/auth/mcp";
import { auth } from "@repo/auth/server";
import { API_POLICY, API_READ, API_WRITE, MCP_SCOPES } from "@repo/mcp/tool-registry";

import { AuthorizationService } from "../../../../../authorization/authorization.service";
import { McpCaller } from "../../../../../authorization/mcp-caller";
import { readBindingsProvider } from "../../../../../authorization/native-read-bindings";
import { MacroController } from "../../../../../macros/presentation/macro.controller";
import { ProtocolController } from "../../../../../protocols/presentation/protocol.controller";
import { FetchTools } from "../../../../../search/presentation/fetch.tools";
import { WorkbookController } from "../../../../../workbooks/presentation/workbook.controller";
import { SessionGuard, SkipSessionLookup } from "../../../../guards/session.guard";
import { AppError, failure, success } from "../../../../utils/fp-utils";
import { legacyOpenAPI } from "../../../../utils/openapi-compat";
import { ApiGrantService } from "../auth/api-grant";
import { McpIdentity } from "../auth/mcp-tokens";
import { McpCalls } from "../calls/mcp-calls";
import { OperationCatalogue } from "../catalogue/operation-catalogue";
import { operationToolName } from "../catalogue/operation-name";
import { MCP_AGENT_WRITES } from "./agent-write.port";
import { InternalOperationDispatch, OPERATION_LIMITS } from "./internal-operation-dispatch";
import { OperationTools } from "./operation-tools";

afterAll(() => vi.restoreAllMocks());

const user = { id: crypto.randomUUID() };
const { macro, protocol, draft, workbookId } = agentWriteFixture(user.id);
const common = { organizationId: macro.organizationId, visibility: "private" };
const workbook = {
  ...common,
  id: workbookId,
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
    input: {
      ...common,
      name: protocol.name,
      family: protocol.family,
      code: protocol.code,
    },
    output: protocol,
  },
  {
    name: "macros.createMacro",
    path: "/api/v1/macros",
    input: {
      ...common,
      name: macro.name,
      language: macro.language,
      code: macro.code,
    },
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
  let client: Awaited<ReturnType<typeof connectMcpClient>>;
  const begin = vi.fn().mockResolvedValue({ writeId: crypto.randomUUID() });
  const finish = vi.fn();
  const grant = {
    userId: user.id,
    clientId: crypto.randomUUID(),
    clientName: "Local test",
    grantId: crypto.randomUUID(),
    grantVersion: 1,
    writePolicyVersion: API_POLICY,
    write: true,
  };
  const scopes = [MCP_SCOPES.read, API_READ, MCP_SCOPES.write, API_WRITE];
  const member = vi.fn();
  const execute = vi.fn();
  beforeAll(async () => {
    vi.spyOn(ApiGrantService.prototype, "require").mockResolvedValue(grant);
    const module = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
        AuthModule.forRoot({
          auth,
          disableGlobalAuthGuard: true,
          disableControllers: true,
        }),
        ORPCModule.forRoot(legacyOpenAPI),
        McpModule.forRoot({
          name: "document-test",
          version: "1",
          decorators: [SkipSessionLookup()],
          auth: {
            verifier: {
              verifyAccessToken: (token: string) =>
                Promise.resolve({
                  token,
                  resource: new URL(mcpResource),
                  scopes,
                  clientId: grant.clientId,
                  expiresAt: Math.floor(Date.now() / 1000) + 60,
                  extra: {
                    userId: user.id,
                    grantId: grant.grantId,
                    grantVersion: grant.grantVersion,
                  },
                }),
            },
            resource: mcpResource,
            authorizationServers: [mcpIssuer],
            scopesSupported: scopes,
            requiredScopes: [MCP_SCOPES.read],
          },
        }),
      ],
      controllers: [ProtocolController, MacroController, WorkbookController],
      providers: [
        OperationTools,
        OperationCatalogue,
        readBindingsProvider,
        { provide: McpIdentity, useExisting: McpCaller },
        InternalOperationDispatch,
        McpCalls,
        FetchTools,
        { provide: APP_GUARD, useClass: SessionGuard },
        { provide: AuthorizationService, useValue: { isOrgMember: member } },
        { provide: ApiGrantService, useValue: ApiGrantService.prototype },
        { provide: MCP_AGENT_WRITES, useValue: { begin, finish } },
        {
          provide: McpCaller,
          useValue: { resolve: () => Promise.resolve(user) },
        },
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
    app.get(OperationCatalogue).initialize();
    await app.get(McpCalls).install(app.get(OperationTools), vi.fn());
    client = await connectMcpClient(app, { token: crypto.randomUUID() });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(ApiGrantService.prototype, "require").mockResolvedValue(grant);
    member.mockResolvedValue(true);
    vi.mocked(auth.api.getSession).mockResolvedValue({ user } as Awaited<
      ReturnType<typeof auth.api.getSession>
    >);
  });

  afterAll(async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
    await client.close();
    await app.close();
  });
  const call = (name: string, input: Record<string, unknown>) =>
    client.callTool({
      name: "call_operation",
      arguments: { name, input },
    });
  it.each(creates)(
    "uses the same visibility default as HTTP for $name",
    async ({ name, path, input, output }) => {
      const { visibility: _visibility, ...fields } = input;
      execute.mockResolvedValue(success(output));
      await request(app.getHttpServer()).post(path).send(fields).expect(201);
      const result = await client.callTool({ name: operationToolName(name), arguments: fields });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
    },
  );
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
    expect(finish.mock.calls[0][1]).toMatchObject({
      outcome: "succeeded",
    });
  });

  it.each(creates)(
    "uses the same private create route and guard for the native $name tool",
    async ({ name, input, output, path }) => {
      execute.mockResolvedValue(success(output));
      const web = await request(app.getHttpServer()).post(path).send(input).expect(201);
      const direct = () =>
        client.callTool({
          name: operationToolName(name),
          arguments: input,
        });
      const result = await direct();
      expect(result.structuredContent, JSON.stringify(result.content)).toEqual({
        status: 201,
        result: web.body as unknown,
      });
      expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
      expect(begin.mock.calls[0][0]).toMatchObject({ operation: name });
      expect(finish.mock.calls[0][1]).toMatchObject({ outcome: "succeeded" });
      member.mockResolvedValue(false);
      expect((await direct()).isError).toBe(true);
      expect(execute).toHaveBeenCalledTimes(2);
    },
  );
  it.each(creates)("keeps the web membership refusal for $name", async ({ name, path, input }) => {
    member.mockResolvedValue(false);
    await request(app.getHttpServer()).post(path).send(input).expect(403);
    const agent = await call(name, input);
    expect(agent.isError).toBe(true);
    expect(JSON.stringify(agent.content)).toContain("Forbidden");
    expect(member.mock.calls[0]).toEqual(member.mock.calls[1]);
    expect(execute).not.toHaveBeenCalled();
  });
  it.each(creates)("keeps the web business refusal for $name", async ({ name, path, input }) => {
    execute.mockResolvedValue(failure(AppError.badRequest("Invalid source")));
    await request(app.getHttpServer()).post(path).send(input).expect(400);
    const agent = await call(name, input);
    expect(agent.isError).toBe(true);
    expect(JSON.stringify(agent.content)).not.toContain("Invalid source");
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
  });
});
