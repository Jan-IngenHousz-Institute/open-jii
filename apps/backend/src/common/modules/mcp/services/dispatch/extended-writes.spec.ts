import { ServiceUnavailableException } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD, HttpAdapterHost } from "@nestjs/core";
import type { McpContext } from "@nestjs/mcp";
import { Test } from "@nestjs/testing";
import { ThrottlerModule } from "@nestjs/throttler";
import { ORPCModule } from "@orpc/nest";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import request from "supertest";
import type { App } from "supertest/types";

import { auth } from "@repo/auth/server";
import { API_POLICY, API_READ, API_WRITE, MCP_SCOPES } from "@repo/mcp/tool-registry";

import { AuthorizationService } from "../../../../../authorization/authorization.service";
import { McpCaller } from "../../../../../authorization/mcp-caller";
import { readBindingsProvider } from "../../../../../authorization/native-read-bindings";
import { ExperimentDashboardsController } from "../../../../../experiments/presentation/experiment-dashboards.controller";
import { ExperimentDataAnnotationsController } from "../../../../../experiments/presentation/experiment-data-annotations.controller";
import { ExperimentDataExportsController } from "../../../../../experiments/presentation/experiment-data-exports.controller";
import { ExperimentFlowsController } from "../../../../../experiments/presentation/experiment-flows.controller";
import { ExperimentJoinCodeRedemptionController } from "../../../../../experiments/presentation/experiment-join-code-redemption.controller";
import { ExperimentJoinCodesController } from "../../../../../experiments/presentation/experiment-join-codes.controller";
import { ExperimentJoinRequestsController } from "../../../../../experiments/presentation/experiment-join-requests.controller";
import { ExperimentLocationsController } from "../../../../../experiments/presentation/experiment-locations.controller";
import { ExperimentMetadataController } from "../../../../../experiments/presentation/experiment-metadata.controller";
import { ExperimentVisualizationsController } from "../../../../../experiments/presentation/experiment-visualizations.controller";
import { ExperimentWorkbooksController } from "../../../../../experiments/presentation/experiment-workbooks.controller";
import { ExperimentController } from "../../../../../experiments/presentation/experiment.controller";
import { MacroController } from "../../../../../macros/presentation/macro.controller";
import { OrganizationJoinRequestsController } from "../../../../../organizations/presentation/organization-join-requests.controller";
import { ProtocolController } from "../../../../../protocols/presentation/protocol.controller";
import { SharingController } from "../../../../../sharing/presentation/sharing.controller";
import { InvitationController } from "../../../../../users/presentation/user-invitation.controller";
import { WorkbookController } from "../../../../../workbooks/presentation/workbook.controller";
import { SessionGuard } from "../../../../guards/session.guard";
import { AppError, failure, success } from "../../../../utils/fp-utils";
import { legacyOpenAPI } from "../../../../utils/openapi-compat";
import { ApiGrantService } from "../auth/api-grant";
import { McpIdentity } from "../auth/mcp-tokens";
import { McpCalls } from "../calls/mcp-calls";
import { OperationCatalogue } from "../catalogue/operation-catalogue";
import { publishedOperations } from "../catalogue/published-api";
import { MCP_AGENT_WRITES } from "./agent-write.port";
import type { AgentWritePort } from "./agent-write.port";
import { InternalOperationDispatch } from "./internal-operation-dispatch";
import { OperationTools } from "./operation-tools";

const apiOperations = publishedOperations();

afterAll(() => vi.restoreAllMocks());
const id = crypto.randomUUID();
const other = crypto.randomUUID();
const user = {
  id: crypto.randomUUID(),
  name: "Test researcher",
  email: "test@example.invalid",
};
const content = { type: "comment", text: "Retest" };
const annotation = { type: "comment", content };
const locations = [{ name: "Plot A", latitude: 50, longitude: 10 }];
const metadata = {
  name: "Plot",
  columns: [{ id: "sample", name: "Sample", type: "string" }],
  rows: [],
  identifierColumnId: "sample",
  experimentQuestionId: "sample",
};
const chart = {
  name: "Light",
  chartFamily: "basic",
  chartType: "line",
  dataConfig: {
    tableName: "raw_data",
    dataSources: ["x", "y"].map((role) => ({
      role,
      columnName: "light",
      tableName: "raw_data",
    })),
  },
};
const visibility = { id, visibility: "public" };
const inputs: Record<string, Record<string, unknown>> = {
  "experiments.createExperiment": {
    name: "Light",
    visibility: "private",
    organizationId: other,
  },
  "experiments.updateExperiment": { id, name: "Light" },
  "experiments.addExperimentLocations": { id, locations },
  "experiments.updateExperimentLocations": { id, locations },
  "experiments.createExperimentMetadata": { id, metadata },
  "experiments.updateExperimentMetadata": { id, metadataId: other, metadata },
  "experiments.createExperimentDashboard": { id, name: "Light" },
  "experiments.updateExperimentDashboard": {
    id,
    dashboardId: other,
    name: "Light",
  },
  "experiments.createExperimentVisualization": { id, ...chart },
  "experiments.updateExperimentVisualization": {
    id,
    visualizationId: other,
    ...chart,
  },
  "experiments.createFlow": {
    id,
    nodes: [
      {
        id: "start",
        type: "question",
        name: "Q1",
        isStart: true,
        content: { kind: "yes_no", text: "Q1" },
      },
    ],
    edges: [],
  },
  "experiments.updateFlow": {
    id,
    nodes: [
      {
        id: "start",
        type: "question",
        name: "Q1",
        isStart: true,
        content: { kind: "yes_no", text: "Q1" },
      },
    ],
    edges: [],
  },
  "experiments.addAnnotation": {
    id,
    tableName: "raw_data",
    rowId: other,
    annotation,
  },
  "experiments.addAnnotationsBulk": {
    id,
    tableName: "raw_data",
    rowIds: [other],
    annotation,
  },
  "experiments.updateAnnotation": { id, annotationId: other, content },
  "experiments.initiateExport": { id, tableName: "raw_data", format: "csv" },
  "experiments.attachWorkbook": { id, workbookId: other },
  "experiments.detachWorkbook": { id },
  "macros.addCompatibleProtocols": { id, protocolIds: [other] },
  "protocols.addCompatibleMacros": { id, macroIds: [other] },
  "experiments.setVisibility": visibility,
  "macros.setVisibility": visibility,
  "protocols.setVisibility": visibility,
  "workbooks.setVisibility": visibility,
  "sharing.createGrant": {
    id,
    resourceType: "experiment",
    granteeType: "user",
    granteeId: other,
  },
  "sharing.updateGrant": {
    id,
    resourceType: "experiment",
    grantId: other,
    role: "viewer",
  },
  "users.createInvitation": {
    resourceType: "experiment",
    resourceId: id,
    email: user.email,
  },
  "experiments.createJoinCode": { id },
  "experiments.redeemJoinCode": { code: "ABCD-EFGH" },
  "experiments.createJoinRequest": { id },
  "experiments.approveJoinRequest": { id, requestId: other },
  "experiments.rejectJoinRequest": { id, requestId: other },
  "organizations.createOrganizationJoinRequest": { id },
  "organizations.decideOrganizationJoinRequest": {
    id,
    requestId: other,
    decision: "reject",
  },
};

const timestamp = new Date().toISOString();
const audit = {
  createdAt: timestamp,
  updatedAt: timestamp,
  createdBy: user.id,
};
const experiment = {
  ...audit,
  id,
  name: "Light",
  description: null,
  status: "active",
  visibility: "private",
  embargoUntil: timestamp,
  anonymizeContributors: false,
  workbookId: null,
  workbookVersionId: null,
  organizationId: other,
};
const child = {
  ...audit,
  id: other,
  experimentId: id,
  name: "Light",
  description: null,
};
const pending = {
  ...audit,
  id: other,
  experimentId: id,
  organizationId: id,
  user: {
    id: user.id,
    firstName: "Test",
    lastName: "Researcher",
    email: null,
    avatarUrl: null,
  },
  status: "pending",
  message: null,
  decidedBy: null,
  decidedAt: null,
};
const flow = {
  ...child,
  graph: { nodes: inputs["experiments.createFlow"].nodes, edges: [] },
};
const dashboard = {
  ...child,
  layout: { columns: 12, rowHeight: 80, gap: 16 },
  widgets: [],
};
const metadataRow = { ...child, metadataId: other, metadata };
const answers: Record<string, unknown> = {
  "experiments.createExperiment": experiment,
  "experiments.updateExperiment": experiment,
  "experiments.addExperimentLocations": [],
  "experiments.updateExperimentLocations": [],
  "experiments.createExperimentMetadata": metadataRow,
  "experiments.updateExperimentMetadata": metadataRow,
  "experiments.createExperimentDashboard": dashboard,
  "experiments.updateExperimentDashboard": dashboard,
  "experiments.createExperimentVisualization": { ...child, ...chart },
  "experiments.updateExperimentVisualization": { ...child, ...chart },
  "experiments.createFlow": flow,
  "experiments.updateFlow": flow,
  "experiments.addAnnotation": { rowsAffected: 1 },
  "experiments.addAnnotationsBulk": { rowsAffected: 1 },
  "experiments.updateAnnotation": { rowsAffected: 1 },
  "experiments.initiateExport": {
    ...audit,
    exportId: other,
    experimentId: id,
    tableName: "raw_data",
    format: "csv",
    status: "queued",
    rowCount: null,
    totalBytes: null,
    partCount: null,
    errorCode: null,
    completedAt: null,
    expiresAt: null,
  },
  "experiments.attachWorkbook": {
    workbookId: other,
    workbookVersionId: id,
    version: 1,
  },
  "experiments.detachWorkbook": experiment,
  "macros.addCompatibleProtocols": [],
  "protocols.addCompatibleMacros": [],
  "experiments.setVisibility": visibility,
  "macros.setVisibility": visibility,
  "protocols.setVisibility": visibility,
  "workbooks.setVisibility": visibility,
  "sharing.createGrant": [],
  "sharing.updateGrant": [],
  "users.createInvitation": {
    ...audit,
    id: other,
    resourceType: "experiment",
    resourceId: id,
    email: user.email,
    tier: "viewer",
    status: "pending",
    invitedBy: user.id,
  },
  "experiments.createJoinCode": {
    ...child,
    code: "ABCD-EFGH",
    expiresAt: null,
    redemptionCount: 0,
  },
  "experiments.redeemJoinCode": { experimentId: id, outcome: "joined" },
  "experiments.createJoinRequest": { joinRequest: pending },
  "experiments.approveJoinRequest": { ...pending, status: "approved" },
  "experiments.rejectJoinRequest": { ...pending, status: "rejected" },
  "organizations.createOrganizationJoinRequest": { joinRequest: pending },
  "organizations.decideOrganizationJoinRequest": {
    ...pending,
    status: "rejected",
  },
};

const operations = Object.keys(inputs).map((name) => {
  const op = apiOperations.find((candidate) => candidate.name === name && candidate.mutation);
  if (!op) throw new Error("Missing published operation " + name);
  return op;
});
describe("web and MCP access parity on the actual controllers", () => {
  let app: INestApplication<App>;
  let tools: OperationTools;
  const grant = {
    userId: user.id,
    grantId: crypto.randomUUID(),
    clientName: "Test",
    clientId: crypto.randomUUID(),
    grantVersion: 1,
    writePolicyVersion: API_POLICY,
    write: true,
  };
  const begin = vi.fn<AgentWritePort["begin"]>();
  const finish = vi.fn<AgentWritePort["finish"]>();
  const writeId = crypto.randomUUID();
  const context = {
    name: "call_operation",
    authInfo: {
      clientId: grant.clientId,
      scopes: [MCP_SCOPES.read, MCP_SCOPES.write, API_READ, API_WRITE],
    },
    signal: new AbortController().signal,
  } as McpContext;
  const execute = vi.fn<(...args: unknown[]) => unknown>(() => {
    return failure(AppError.forbidden("Use case denied access"));
  });
  const can = vi.fn().mockResolvedValue({ allow: false });
  const isOrgMember = vi.fn().mockResolvedValue(false);
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthModule.forRoot({
          auth,
          disableGlobalAuthGuard: true,
          disableControllers: true,
        }),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
        ORPCModule.forRoot(legacyOpenAPI),
      ],
      controllers: [
        ExperimentController,
        ExperimentDashboardsController,
        ExperimentDataAnnotationsController,
        ExperimentDataExportsController,
        ExperimentFlowsController,
        ExperimentJoinCodeRedemptionController,
        ExperimentJoinCodesController,
        ExperimentJoinRequestsController,
        ExperimentLocationsController,
        ExperimentMetadataController,
        ExperimentVisualizationsController,
        ExperimentWorkbooksController,
        MacroController,
        OrganizationJoinRequestsController,
        ProtocolController,
        SharingController,
        InvitationController,
        WorkbookController,
      ],
      providers: [
        { provide: APP_GUARD, useClass: SessionGuard },
        OperationTools,
        OperationCatalogue,
        readBindingsProvider,
        { provide: McpIdentity, useExisting: McpCaller },
        {
          provide: InternalOperationDispatch,
          useFactory: (host: HttpAdapterHost) => new InternalOperationDispatch(host),
          inject: [HttpAdapterHost],
        },
        {
          provide: McpCaller,
          useValue: { resolve: () => Promise.resolve(user) },
        },
        { provide: McpCalls, useValue: { nameOperation: vi.fn() } },
        { provide: ApiGrantService, useValue: ApiGrantService.prototype },
        { provide: MCP_AGENT_WRITES, useValue: { begin, finish } },
        { provide: AuthorizationService, useValue: { can, isOrgMember } },
      ],
    })
      .useMocker(() => ({ execute }))
      .compile();
    app = module.createNestApplication();
    await app.listen(0, "127.0.0.1");
    tools = app.get(OperationTools);
  });
  afterAll(async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
    await app.close();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    execute.mockReset();
    vi.spyOn(ApiGrantService.prototype, "require").mockResolvedValue(grant);
    begin.mockResolvedValue({ writeId });
    can.mockResolvedValue({ allow: false });
    isOrgMember.mockResolvedValue(false);
    vi.mocked(auth.api.getSession).mockResolvedValue({ user } as Awaited<
      ReturnType<typeof auth.api.getSession>
    >);
  });
  it.each([
    "experiments.approveJoinRequest",
    "experiments.rejectJoinRequest",
    "organizations.decideOrganizationJoinRequest",
    "experiments.redeemJoinCode",
  ])("returns the route refusal for a stale %s without sending it twice", async (name) => {
    const operation = operations.find((op) => op.name === name);
    if (!operation) throw new Error(name);
    const input = inputs[name];
    const encoded = await operation.encode(input);
    const error =
      name === "experiments.redeemJoinCode"
        ? AppError.notFound("This code has expired or was revoked")
        : AppError.conflict("Join request is no longer pending");
    can.mockResolvedValue({ allow: true });
    execute.mockReturnValueOnce(failure(error)).mockReturnValueOnce(failure(error));
    const method = encoded.method.toLowerCase() as "post" | "patch";
    await request(app.getHttpServer())
      [method](encoded.path)
      .type("json")
      .send(encoded.body)
      .expect(error.statusCode);
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
    const args = { name, input, idempotencyKey: crypto.randomUUID() };
    await expect(tools.call(args, context)).rejects.toMatchObject({
      status: error.statusCode,
    });
    if (name === "experiments.approveJoinRequest" || name === "experiments.rejectJoinRequest")
      expect(finish).toHaveBeenCalledExactlyOnceWith(writeId, { outcome: "failed" });
    else expect(finish).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
  });

  it.each(operations)("leaves an uncertain $name pending after a 503", async ({ name }) => {
    can.mockResolvedValue({ allow: true });
    isOrgMember.mockResolvedValue(true);
    execute.mockImplementationOnce(() => {
      throw new ServiceUnavailableException();
    });
    await expect(tools.call({ name, input: inputs[name] }, context)).rejects.toThrow(
      "outcome unknown",
    );
    expect(execute).toHaveBeenCalledOnce();
    expect(finish).not.toHaveBeenCalled();
  });

  it.each(operations)(
    "matches the web answer and use case arguments for $name",
    async (operation) => {
      can.mockResolvedValue({ allow: true });
      isOrgMember.mockResolvedValue(true);
      execute.mockClear();
      const answer = success(answers[operation.name]);
      execute.mockReturnValueOnce(answer).mockReturnValueOnce(answer);
      const encoded = await operation.encode(inputs[operation.name]);
      const method = encoded.method.toLowerCase() as "post" | "put" | "patch";
      const web = await request(app.getHttpServer())
        [method](encoded.path)
        .type("json")
        .send(encoded.body);
      expect(web.status, web.text).toBeGreaterThanOrEqual(200);
      expect(web.status, web.text).toBeLessThan(300);
      vi.mocked(auth.api.getSession).mockResolvedValue(null);
      await expect(
        tools.call(
          {
            name: operation.name,
            input: inputs[operation.name],
          },
          context,
        ),
      ).resolves.toEqual({ result: web.body as unknown });
      expect(finish).toHaveBeenCalledWith(
        writeId,
        expect.objectContaining({
          outcome: "succeeded",
        }),
      );
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
    },
  );
  it.each(operations)("keeps the web refusal for $name", async (operation) => {
    const input = inputs[operation.name];
    const encoded = await operation.encode(input);
    const web = request(app.getHttpServer());
    const method = encoded.method.toLowerCase() as "post" | "put" | "patch";
    const checks = [can, isOrgMember, execute];
    for (const check of checks) check.mockClear();
    const response = await web[method](encoded.path).type("json").send(encoded.body);
    expect(response.status, response.text).toBe(403);
    const calls = checks.map((mock) => mock.mock.calls.length);
    expect(calls.reduce((a, b) => a + b, 0)).toBe(1);
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
    await expect(
      tools.call(
        {
          name: operation.name,
          input,
        },
        context,
      ),
    ).rejects.toMatchObject({ status: 403 });
    if (execute.mock.calls.length === 0)
      expect(finish).toHaveBeenCalledWith(writeId, { outcome: "failed" });
    else expect(finish).not.toHaveBeenCalled();
    const delta = checks.map((mock, i) => mock.mock.calls.length - calls[i]);
    expect(delta).toEqual(calls);
    for (const check of checks) expect(check.mock.calls[0]).toEqual(check.mock.calls[1]);
  });
});
