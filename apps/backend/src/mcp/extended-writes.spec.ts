import { ForbiddenException } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD, HttpAdapterHost } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { ThrottlerModule } from "@nestjs/throttler";
import { ORPCError, ORPCModule } from "@orpc/nest";
import { experimental_RethrowHandlerPlugin as RethrowHandlerPlugin } from "@orpc/server/plugins";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import request from "supertest";
import type { App } from "supertest/types";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { auth } from "@repo/auth/server";

import { AuthorizationService } from "../authorization/authorization.service";
import { SessionGuard } from "../common/guards/session.guard";
import { success } from "../common/utils/fp-utils";
import { ExperimentDashboardsController } from "../experiments/presentation/experiment-dashboards.controller";
import { ExperimentDataAnnotationsController } from "../experiments/presentation/experiment-data-annotations.controller";
import { ExperimentDataExportsController } from "../experiments/presentation/experiment-data-exports.controller";
import { ExperimentFlowsController } from "../experiments/presentation/experiment-flows.controller";
import { ExperimentJoinCodeRedemptionController } from "../experiments/presentation/experiment-join-code-redemption.controller";
import { ExperimentJoinCodesController } from "../experiments/presentation/experiment-join-codes.controller";
import { ExperimentJoinRequestsController } from "../experiments/presentation/experiment-join-requests.controller";
import { ExperimentLocationsController } from "../experiments/presentation/experiment-locations.controller";
import { ExperimentMetadataController } from "../experiments/presentation/experiment-metadata.controller";
import { ExperimentVisualizationsController } from "../experiments/presentation/experiment-visualizations.controller";
import { ExperimentWorkbooksController } from "../experiments/presentation/experiment-workbooks.controller";
import { ExperimentController } from "../experiments/presentation/experiment.controller";
import { MacroController } from "../macros/presentation/macro.controller";
import { OrganizationJoinRequestsController } from "../organizations/presentation/organization-join-requests.controller";
import { ProtocolController } from "../protocols/presentation/protocol.controller";
import { SharingController } from "../sharing/presentation/sharing.controller";
import { InvitationController } from "../users/presentation/user-invitation.controller";
import { WorkbookController } from "../workbooks/presentation/workbook.controller";
import { InternalOperationDispatch } from "./internal-operation-dispatch";
import { EXTENDED_WRITES, WRITE_OPERATIONS } from "./operation-catalogue";
import type { OperationPrincipal } from "./operation-principal";

const id = crypto.randomUUID();
const other = crypto.randomUUID();
const user = {
  id: crypto.randomUUID(),
  name: "Test researcher",
  email: "test@example.invalid",
} as OperationPrincipal;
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
    dataSources: ["x", "y"].map((role) => ({ role, columnName: "light", tableName: "raw_data" })),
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
  "experiments.updateExperimentDashboard": { id, dashboardId: other, name: "Light" },
  "experiments.createExperimentVisualization": { id, ...chart },
  "experiments.updateExperimentVisualization": { id, visualizationId: other, ...chart },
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
  "experiments.addAnnotation": { id, tableName: "raw_data", rowId: other, annotation },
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
  "sharing.updateGrant": { id, resourceType: "experiment", grantId: other, role: "viewer" },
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
  "organizations.decideOrganizationJoinRequest": { id, requestId: other, decision: "reject" },
};

const timestamp = new Date().toISOString();
const audit = { createdAt: timestamp, updatedAt: timestamp, createdBy: user.id };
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
const child = { ...audit, id: other, experimentId: id, name: "Light", description: null };
const pending = {
  ...audit,
  id: other,
  experimentId: id,
  organizationId: id,
  user: { id: user.id, firstName: "Test", lastName: "Researcher", email: null, avatarUrl: null },
  status: "pending",
  message: null,
  decidedBy: null,
  decidedAt: null,
};
const flow = { ...child, graph: { nodes: inputs["experiments.createFlow"].nodes, edges: [] } };
const dashboard = { ...child, layout: { columns: 12, rowHeight: 80, gap: 16 }, widgets: [] };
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
  "experiments.attachWorkbook": { workbookId: other, workbookVersionId: id, version: 1 },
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
  "organizations.decideOrganizationJoinRequest": { ...pending, status: "rejected" },
};

describe("extended write enrolment", () => {
  it("excludes every DELETE, including revocations and cancellations", () => {
    const deletes = WRITE_OPERATIONS.filter(({ name }) => {
      const [domain, procedure] = name.split(".");
      const procedures = contract[domain as keyof typeof contract] as Record<
        string,
        { "~orpc": { route: { method?: string } } }
      >;
      return procedures[procedure]["~orpc"].route.method === "DELETE";
    });
    expect(deletes).toEqual([]);
    expect(Object.keys(answers).sort()).toEqual(Object.keys(inputs).sort());
    expect(EXTENDED_WRITES.map(({ name }) => name).sort()).toEqual(Object.keys(inputs).sort());
  });
  it.each([
    { name: "Light" },
    { name: "Light", visibility: "public", members: [{ userId: other }] },
    {
      name: "Light",
      visibility: "private",
      embargoUntil: new Date(Date.now() + 14 * 86400000).toISOString(),
    },
  ])("passes through the experiment sharing fields in %o", async (fields) => {
    const operation = EXTENDED_WRITES.find((op) => op.name === "experiments.createExperiment");
    if (!operation) throw new Error("Missing experiment creation");
    const { request } = await operation.request({ ...fields });
    expect(JSON.parse(request.body ?? "null")).toEqual(fields);
  });
});

describe("web and MCP access parity on the actual controllers", () => {
  let app: INestApplication<App>;
  let dispatch: InternalOperationDispatch;
  const execute = vi.fn<(...args: unknown[]) => unknown>(() => {
    throw new ForbiddenException("Use case denied access");
  });
  const can = vi.fn().mockResolvedValue({ allow: false });
  const isOrgMember = vi.fn().mockResolvedValue(false);
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthModule.forRoot({ auth, disableGlobalAuthGuard: true, disableControllers: true }),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
        ORPCModule.forRoot({
          plugins: [new RethrowHandlerPlugin({ filter: (error) => !(error instanceof ORPCError) })],
        }),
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
        { provide: AuthorizationService, useValue: { can, isOrgMember } },
      ],
    })
      .useMocker(() => ({ execute }))
      .compile();
    app = module.createNestApplication();
    await app.init();
    dispatch = new InternalOperationDispatch(app.get(HttpAdapterHost));
  });
  afterAll(async () => {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
    dispatch.onApplicationShutdown();
    await app.close();
  });
  beforeEach(() => {
    can.mockResolvedValue({ allow: false });
    isOrgMember.mockResolvedValue(false);
    vi.mocked(auth.api.getSession).mockResolvedValue({ user } as Awaited<
      ReturnType<typeof auth.api.getSession>
    >);
  });
  it.each(EXTENDED_WRITES)(
    "matches the web answer and use case arguments for $name",
    async (operation) => {
      can.mockResolvedValue({ allow: true });
      isOrgMember.mockResolvedValue(true);
      execute.mockClear();
      const answer = success(answers[operation.name]);
      execute.mockReturnValueOnce(answer).mockReturnValueOnce(answer);
      const { request: encoded } = await operation.request(inputs[operation.name]);
      const method = encoded.method.toLowerCase() as "post" | "put" | "patch";
      const web = await request(app.getHttpServer())
        [method](encoded.path)
        .type("json")
        .send(encoded.body);
      expect(web.status, web.text).toBeGreaterThanOrEqual(200);
      expect(web.status, web.text).toBeLessThan(300);
      await expect(dispatch.write(encoded, user, { operation: operation.name })).resolves.toEqual(
        web.body,
      );
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1]);
    },
  );
  it.each(EXTENDED_WRITES)("keeps the web refusal for $name", async (operation) => {
    const input = inputs[operation.name];
    const { request: encoded } = await operation.request(input);
    expect(encoded.body ?? "").not.toContain("idempotencyKey");
    const web = request(app.getHttpServer());
    const method = encoded.method.toLowerCase() as "post" | "put" | "patch";
    const checks = [can, isOrgMember, execute];
    for (const check of checks) check.mockClear();
    const response = await web[method](encoded.path).type("json").send(encoded.body);
    expect(response.status, response.text).toBe(403);
    const { message } = z.object({ message: z.string() }).parse(response.body);
    const calls = checks.map((mock) => mock.mock.calls.length);
    expect(calls.reduce((a, b) => a + b, 0)).toBe(1);
    await expect(
      dispatch.write(encoded, user, { operation: operation.name }),
    ).rejects.toMatchObject({ status: 403, message });
    const delta = checks.map((mock, i) => mock.mock.calls.length - calls[i]);
    expect(delta).toEqual(calls);
    for (const check of checks) expect(check.mock.calls[0]).toEqual(check.mock.calls[1]);
  });
});
