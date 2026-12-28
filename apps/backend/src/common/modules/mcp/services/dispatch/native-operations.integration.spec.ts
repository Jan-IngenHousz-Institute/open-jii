import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { HttpAdapterHost } from "@nestjs/core";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { createORPCClient } from "@orpc/client";
import { getProcedureContractOrThrow } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { OpenAPILink } from "@orpc/openapi/fetch";
import { randomBytes } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import {
  deviceGroupMembers,
  deviceGroups,
  eq,
  experimentDashboards,
  experiments,
  experimentDevices,
  experimentVisualizations,
  flows,
  protocolMacros,
  workbookVersions,
} from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { resourceMetricsCacheKey } from "../../../../../metrics/application/resource-metrics.service";
import { MetricsDataSourceService } from "../../../../../metrics/application/services/metrics-data-source.service";
import { scopedInputsCacheKey } from "../../../../../metrics/application/use-cases/get-scoped-metrics/get-scoped-metrics";
import { CACHE_PORT } from "../../../../../metrics/core/ports/cache.port";
import type { CachePort } from "../../../../../metrics/core/ports/cache.port";
import { httpReads, enrolledOperation } from "../../../../../test/mcp/catalogue.fixture";
import {
  useMcpHarness,
  protocolEras,
  expectToolRefusal,
} from "../../../../../test/mcp/mcp-harness";
import { PublishVersionUseCase } from "../../../../../workbooks/application/use-cases/publish-version/publish-version";
import { assertSuccess, success } from "../../../../utils/fp-utils";
import { MCP_PATH } from "../auth/mcp-routes";
import { operationToolName } from "../catalogue/operation-name";

const suite = useMcpHarness();
const { app, tokenFor } = suite;

describe.each(protocolEras)("operation catalogue over %s", (era) => {
  it("resolves recursive schemas from the serialized tool document", async () => {
    const id = await app.createTestUser();
    const client = await connectMcpClient(app.application, { era, token: await tokenFor(id) });
    try {
      const listing = await client.listTools();
      const tools = z
        .array(
          z.object({
            name: z.string(),
            inputSchema: z.record(z.string(), z.unknown()),
            outputSchema: z.record(z.string(), z.unknown()).optional(),
          }),
        )
        .parse(JSON.parse(JSON.stringify(listing.tools)));
      for (const tool of tools) {
        expect(tool.inputSchema.type, tool.name).toBe("object");
        for (const key of ["anyOf", "oneOf", "allOf"]) {
          expect.soft(tool.inputSchema, tool.name).not.toHaveProperty(key);
        }
        z.fromJSONSchema(tool.inputSchema);
        if (tool.outputSchema) z.fromJSONSchema(tool.outputSchema);
      }
      const shape = (name: string) => {
        const tool = tools.find((t) => t.name === name);
        if (!tool) throw new Error("Missing tool " + name);
        return z.fromJSONSchema(tool.inputSchema);
      };
      const search = shape("search_globalSearch");
      expect(search.safeParse({ query: "leaf" }).success).toBe(true);
      const experiment = { view: "experiment", status: "active" };
      expect(search.parse(experiment)).toEqual(experiment);
      expect(search.safeParse({ view: "device" }).success).toBe(false);

      const get = shape("experiments_getExperimentData");
      const table = { id, tableName: "raw_data" };
      const page = { ...table, page: 1, pageSize: 10 };
      const aggregation = JSON.stringify({
        functions: [{ column: "value", function: "avg", alias: "mean" }],
      });
      expect(get.safeParse(page).success).toBe(true);
      expect(get.safeParse({ ...table, aggregation, limit: 5 }).success).toBe(true);
      expect(get.safeParse({ ...page, pageSize: 101 }).success).toBe(false);
      expect(get.safeParse({ tableName: "raw_data" }).success).toBe(false);
      // The portable shape lists each field. Dispatch still enforces the original branches.
      for (const request of [
        { name: "experiments_getExperimentData", arguments: { ...page, aggregation, limit: 5 } },
        { name: "search_globalSearch", arguments: { view: "macro", status: "active" } },
      ]) {
        const denied = await client.callTool(request);
        expect(denied.isError, request.name).toBe(true);
        expect(JSON.stringify(denied.content), request.name).toContain("BAD_REQUEST");
      }
      expect(tools.find((t) => t.name === "protocols_getProtocol")?.outputSchema).toHaveProperty(
        "$defs",
      );
    } finally {
      await client.close();
    }
  });

  interface Researcher {
    id: string;
    email: string;
    cookie: string;
    token: string;
  }
  type Mcp = Awaited<ReturnType<typeof connectMcpClient>>;

  async function researcher(email: string): Promise<Researcher> {
    const id = await app.createTestUser({ email, emailVerified: true, name: email });
    await suite.auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const { otp } = await suite.auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
    if (!otp) throw new Error("No sign-in code was stored");
    const { headers } = await suite.auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    const cookie = headers
      .getSetCookie()
      .map((entry) => entry.split(";", 1)[0])
      .join("; ");
    return { id, email, cookie, token: await tokenFor(id) };
  }

  /** The path the web client's own oRPC link requests for this read and input. */
  async function webPath(name: string, input: Record<string, unknown>) {
    let requested: URL | undefined;
    const web = createORPCClient<
      Record<string, Record<string, (input: unknown) => Promise<unknown>>>
    >(
      new OpenAPILink(contract, {
        origin: "http://web.invalid",
        fetch: (request) => {
          requested = new URL(request);
          return Promise.resolve(Response.json(null));
        },
      }),
    );
    const [domain, procedure] = name.split(".");
    await web[domain][procedure](input);
    if (!requested) throw new Error(`The web client sent no request for ${name}`);
    return `${requested.pathname}${requested.search}`;
  }

  /** The web API's answer to a researcher's browser session. */
  async function rest(name: string, input: Record<string, unknown>, cookie: string) {
    const response = await app.get(await webPath(name, input)).set("Cookie", cookie);
    return { status: response.status, body: response.body as unknown };
  }

  function call(client: Mcp, name: string, input: Record<string, unknown>) {
    return client.callTool({ name: TOOL_REGISTRY.call_operation.name, arguments: { name, input } });
  }

  async function expectSameAnswer(
    client: Mcp,
    name: string,
    input: Record<string, unknown>,
    cookie: string,
  ) {
    const [tool, web] = await Promise.all([call(client, name, input), rest(name, input, cookie)]);
    const direct = await client.callTool({ name: operationToolName(name), arguments: input });
    if (web.status === 200) {
      expect(direct.structuredContent, name).toEqual({ result: web.body });
      const [block] = z
        .tuple([z.object({ type: z.literal("text"), text: z.string() })])
        .parse(direct.content);
      expect(JSON.parse(block.text), name).toEqual(direct.structuredContent);
      expect(tool.isError, name).not.toBe(true);
      expect(tool.structuredContent, name).toEqual({ result: web.body });
      expect(tool.content, name).toEqual([
        { type: "text", text: JSON.stringify(tool.structuredContent) },
      ]);
    } else {
      const { message } = z.object({ message: z.string().min(1) }).parse(web.body);
      expect(direct.isError, name).toBe(true);
      expect(direct.structuredContent, name).toBeUndefined();
      if (web.status === 403 || web.status === 404) {
        expect(JSON.stringify(direct.content), name).toContain(
          web.status === 403 ? "FORBIDDEN" : "NOT_FOUND",
        );
      }
      expectToolRefusal(tool, message, `${name} REST ${web.status}`);
    }
    return web;
  }

  async function seedIot(ownerId: string, otherId: string) {
    const [group] = await app.database
      .insert(deviceGroups)
      .values({
        name: "Greenhouse sensors",
        createdBy: ownerId,
        organizationId: await app.personalOrganizationId(ownerId),
      })
      .returning();
    const device = await app.createIotDevice({ createdBy: ownerId, visibility: "private" });
    await app.database.insert(deviceGroupMembers).values({
      groupId: group.id,
      deviceId: device.id,
      addedBy: ownerId,
    });
    const { experiment } = await app.createExperiment({ name: "Canopy", userId: ownerId });
    const { experiment: privateTrial } = await app.createExperiment({
      name: "Hidden device binding",
      userId: await app.createTestUser({}),
    });
    await app.database.insert(experimentDevices).values([
      { experimentId: experiment.id, deviceId: device.id, addedBy: ownerId },
      { experimentId: privateTrial.id, deviceId: device.id, addedBy: privateTrial.createdBy },
    ]);
    const definition = await app.createCalibrationDefinition({
      name: "Light calibration",
      createdBy: ownerId,
      family: "minipar",
      visibility: "private",
    });
    await app.createCalibrationDefinition({
      name: "Other calibration",
      createdBy: otherId,
      family: "minipar",
      visibility: "private",
    });
    return { group, device, experiment, definition };
  }
  async function fixtures() {
    const owner = await researcher(`calibrations-enabled-${crypto.randomUUID()}@example.com`);
    const other = await researcher(`other-${crypto.randomUUID()}@example.com`);
    const protocol = await app.createProtocol({
      name: "Private chlorophyll protocol",
      createdBy: owner.id,
      visibility: "private",
    });
    const otherProtocol = await app.createProtocol({
      name: "Other private protocol",
      createdBy: other.id,
      visibility: "private",
    });
    const publicProtocol = await app.createProtocol({
      name: "Public chlorophyll protocol",
      createdBy: other.id,
      visibility: "public",
    });
    const macro = await app.createMacro({
      name: "Private chlorophyll macro",
      createdBy: owner.id,
      visibility: "private",
    });
    await app.database
      .insert(protocolMacros)
      .values({ protocolId: protocol.id, macroId: macro.id });
    const workbook = await app.createWorkbook({
      name: "Private chlorophyll workbook",
      createdBy: owner.id,
      visibility: "private",
    });
    const [version] = await app.database
      .insert(workbookVersions)
      .values({ workbookId: workbook.id, version: 1, cells: [], createdBy: owner.id })
      .returning();

    const { experiment } = await app.createExperiment({
      userId: owner.id,
      name: "Private leaf trial",
      visibility: "private",
    });
    const experimentId = experiment.id;
    await app.database.insert(flows).values({ experimentId, graph: app.sampleFlowGraph() });
    const [dashboard] = await app.database
      .insert(experimentDashboards)
      .values({ experimentId, name: "Leaf dashboard", createdBy: owner.id })
      .returning();
    const [chart] = await app.database
      .insert(experimentVisualizations)
      .values({
        experimentId,
        name: "Leaf chart",
        createdBy: owner.id,
        chartFamily: "basic",
        chartType: "bar",
        config: {},
        dataConfig: {
          tableName: "raw_data",
          dataSources: [
            { tableName: "raw_data", columnName: "line", role: "x" },
            { tableName: "raw_data", columnName: "count", role: "y" },
          ],
        },
      })
      .returning();
    app.sessionLookup.mockImplementation((options) => suite.auth.api.getSession(options));
    return {
      owner,
      other,
      protocol,
      otherProtocol,
      publicProtocol,
      macro,
      workbook,
      version,
      experiment,
      dashboard,
      chart,
      iot: await seedIot(owner.id, other.id),
    };
  }

  async function withClients<T>(
    tokens: string[],
    run: (...clients: Mcp[]) => Promise<T>,
  ): Promise<T> {
    const clients = await Promise.all(
      tokens.map((token) => connectMcpClient(app.application, { token, era })),
    );
    try {
      return await run(...clients);
    } finally {
      await Promise.all(clients.map((client) => client.close()));
      app.afterEach();
    }
  }

  it("applies native metrics access to each caller even after the shared cache is warm", async () => {
    const f = await fixtures();
    const cache = app.module.get<CachePort>(CACHE_PORT);
    const keys = [
      scopedInputsCacheKey("warehouse"),
      resourceMetricsCacheKey("warehouse", "experiment"),
    ];
    const clear = () => Promise.all(keys.map((key) => cache.invalidate(key)));
    const source = app.module.get(MetricsDataSourceService);
    const provider = source.readsFor("warehouse");
    const experimentId = f.experiment.id;
    const date = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await clear();
    const mocks = [
      vi.spyOn(source, "sourceFor").mockResolvedValue("warehouse"),
      vi.spyOn(source, "sourceForUser").mockResolvedValue("warehouse"),
      vi
        .spyOn(provider, "getScopedDailyActivity")
        .mockResolvedValue(success([{ date, experimentId, measurements: 17 }])),
      vi
        .spyOn(provider, "getContributorPairs")
        .mockResolvedValue(success([{ experimentId, userId: f.owner.id }])),
      vi
        .spyOn(provider, "getDevicePairs")
        .mockResolvedValue(success([{ experimentId, clientId: "private-meter" }])),
      vi.spyOn(provider, "getActivityWindows").mockResolvedValue(
        success({
          measurements24h: 0,
          measurements30d: 100,
          experiments30d: 3,
          contributors30d: 4,
          devices30d: 5,
          computedAt: null,
          lastMeasurementAt: null,
        }),
      ),
    ];
    try {
      await withClients([f.owner.token, f.other.token], async (owner, other) => {
        const scoped = "metrics.getScopedMetrics";
        const input = { scope: "experiment", experimentId };
        const mine = await expectSameAnswer(owner, scoped, input, f.owner.cookie);
        expect(mine.body).toMatchObject({
          scoped: { measurements30d: 17, contributors30d: 1, devices30d: 1 },
          baseline: { measurements30d: 100 },
        });
        expect(JSON.stringify(mine.body)).not.toContain(f.owner.id);
        expect(JSON.stringify(mine.body)).not.toContain("private-meter");
        const denied = await expectSameAnswer(other, scoped, input, f.other.cookie);
        expect(denied.status).toBe(403);
        const organization = {
          scope: "organization",
          organizationId: await app.personalOrganizationId(f.owner.id),
        };
        const hidden = await expectSameAnswer(other, scoped, organization, f.other.cookie);
        expect(hidden.status).toBe(403);

        const resources = "metrics.getResourceMetrics";
        const kind = { kind: "experiment" };
        const visible = await expectSameAnswer(owner, resources, kind, f.owner.cookie);
        expect(visible.body).toMatchObject({
          totalMeasurements: 17,
          busiest: { id: experimentId, name: f.experiment.name, measurements: 17 },
        });
        const filtered = await expectSameAnswer(other, resources, kind, f.other.cookie);
        expect(filtered.body).toMatchObject({
          totalMeasurements: 0,
          activeCount: 0,
          busiest: null,
        });
        expect(JSON.stringify(filtered.body)).not.toContain(experimentId);
        expect(JSON.stringify(filtered.body)).not.toContain(f.experiment.name);
      });
    } finally {
      for (const mock of mocks) mock.mockRestore();
      await clear();
    }
  });

  it("matches native answers and refusals for representative reads and deprecated lists", async () => {
    const f = await fixtures();
    const relations = await relationFixtures(f.owner, f.other);
    const searchTerm = "chlorophyll & ü/+";
    // These examples exercise differences in filtering, masking and access across callers.
    const parity = {
      "experiments.getExperimentTables": { inputs: [{ id: f.experiment.id }], private: true },
      "organizations.getOrganization": {
        inputs: [{ id: relations.organizationId }],
        otherStatus: 404,
      },
      "organizations.listOrganizationResources": {
        inputs: [{ id: relations.organizationId }],
        otherStatus: 404,
      },
      "organizations.listGranteeTeams": {
        inputs: [{ resourceType: "workbook", id: relations.workbookId }],
        otherStatus: 404,
      },
      "sharing.searchGranteeOrganizations": {
        inputs: [{ query: relations.term, limit: 5 }, {}],
      },
      "iot.listIotDeviceGroups": { inputs: [{}], hidden: f.iot.group.id },
      "iot.getIotDeviceGroup": { inputs: [{ groupId: f.iot.group.id }], private: true },
      "iot.listDeviceExperiments": { inputs: [{ deviceId: f.iot.device.id }], private: true },
      "iot.listCalibrationDefinitions": { inputs: [{ family: "minipar" }], private: true },
      "search.globalSearch": {
        inputs: [
          { query: "chlorophyll" },
          {
            view: "global",
            query: "chlorophyll",
            types: ["protocol", "workbook"],
            excludeTypes: "workbook",
            sort: [{ field: "name", direction: "desc" }],
            limit: 2,
          },
          { view: "experiment", status: "active" },
          { view: "protocol", query: "chlorophyll", scope: "related" },
          { view: "macro", fields: "summary", page: 1 },
          { view: "workbook", query: "   " },
          { view: "organization", scope: "related" },
        ],
      },
      "protocols.getProtocol": { inputs: [{ id: f.protocol.id }], private: true },
      "macros.getMacro": { inputs: [{ id: f.macro.id }], private: true },
      "workbooks.getWorkbook": { inputs: [{ id: f.workbook.id }], private: true },
      "experiments.listHomeExperiments": { inputs: [{}] },
      "experiments.getExperiment": { inputs: [{ id: f.experiment.id }], private: true },
      "experiments.getExperimentAccess": { inputs: [{ id: f.experiment.id }], private: true },
      "experiments.listExperimentMetadata": { inputs: [{ id: f.experiment.id }], private: true },
      "experiments.getExperimentLocations": { inputs: [{ id: f.experiment.id }], private: true },
      "experiments.listExperimentContributors": {
        inputs: [{ id: f.experiment.id }],
        private: true,
      },
      "experiments.getFlow": { inputs: [{ id: f.experiment.id }], private: true },
      "experiments.listExperimentDashboards": { inputs: [{ id: f.experiment.id }], private: true },
      "experiments.getExperimentDashboard": {
        inputs: [{ id: f.experiment.id, dashboardId: f.dashboard.id }],
        private: true,
      },
      "experiments.listExperimentVisualizations": {
        inputs: [{ id: f.experiment.id }],
        private: true,
      },
      "experiments.getExperimentVisualization": {
        inputs: [{ id: f.experiment.id, visualizationId: f.chart.id }],
        private: true,
      },
      "protocols.listProtocols": {
        inputs: [
          {},
          {
            search: "chlorophyll",
            page: 1,
            pageSize: 5,
            visibility: ["private", "public"],
            sort: [{ field: "name", direction: "asc" }],
          },
          { search: searchTerm, page: 2 },
        ],
        hidden: f.protocol.id,
      },
      "protocols.listCompatibleMacros": { inputs: [{ id: f.protocol.id }], private: true },
      "macros.listMacros": {
        inputs: [{}, { search: "chlorophyll", page: 1, fields: "summary" }],
        hidden: f.macro.id,
      },
      "macros.listCompatibleProtocols": { inputs: [{ id: f.macro.id }], private: true },
      "workbooks.listWorkbooks": {
        inputs: [{}, { search: "chlorophyll", page: 1, pageSize: 1 }],
        hidden: f.workbook.id,
      },
      "workbooks.listWorkbookVersions": { inputs: [{ id: f.workbook.id }], private: true },
      "workbooks.getWorkbookVersion": {
        inputs: [{ id: f.workbook.id, versionId: f.version.id }],
        private: true,
      },
    } satisfies Record<
      string,
      { inputs: Record<string, unknown>[]; hidden?: string; private?: true; otherStatus?: 404 }
    >;

    await withClients([f.owner.token, f.other.token], async (ownerMcp, otherMcp) => {
      for (const [name, testCase] of Object.entries(parity)) {
        for (const input of testCase.inputs) {
          const mine = await expectSameAnswer(ownerMcp, name, input, f.owner.cookie);
          const theirs = await expectSameAnswer(otherMcp, name, input, f.other.cookie);
          expect(mine.status, name).toBe(200);
          const otherStatus =
            "otherStatus" in testCase ? testCase.otherStatus : "private" in testCase ? 403 : 200;
          expect(theirs.status, name).toBe(otherStatus);
          if ("hidden" in testCase && Object.keys(input).length === 0) {
            const ids = (body: unknown) =>
              z
                .array(z.object({ id: z.string() }))
                .parse(body)
                .map(({ id }) => id);
            expect(ids(mine.body), name).toContain(testCase.hidden);
            expect(ids(theirs.body), name).not.toContain(testCase.hidden);
          }
        }
      }
      const devices = await call(ownerMcp, "search.globalSearch", { view: "device" });
      expect(devices.isError).toBe(true);
      expect(devices.structuredContent).toBeUndefined();
      const ownList = await call(ownerMcp, "protocols.listProtocols", {});
      const listed = z
        .object({ result: z.array(z.object({ id: z.string() })) })
        .parse(ownList.structuredContent);
      expect(listed.result.map(({ id }) => id)).toEqual(
        expect.arrayContaining([f.protocol.id, f.publicProtocol.id]),
      );
      expect(listed.result.map(({ id }) => id)).not.toContain(f.otherProtocol.id);
    });
  }, 30_000);

  it("keeps dashboards and charts inside the requested experiment", async () => {
    const f = await fixtures();
    const { experiment } = await app.createExperiment({ userId: f.owner.id, name: "Other trial" });
    await withClients([f.owner.token], async (client) => {
      for (const [name, input] of [
        ["experiments.getExperimentDashboard", { id: experiment.id, dashboardId: f.dashboard.id }],
        [
          "experiments.getExperimentVisualization",
          { id: experiment.id, visualizationId: f.chart.id },
        ],
      ] as const) {
        const answer = await expectSameAnswer(client, name, input, f.owner.cookie);
        expect(answer.status, name).toBe(404);
      }
    });
  });
  it("keeps the original list results when moving to the matching search view", async () => {
    const f = await fixtures();
    await withClients([f.owner.token], async (client) => {
      for (const [view, name, options] of [
        ["protocol", "protocols.listProtocols", {}],
        ["macro", "macros.listMacros", { fields: "summary" }],
        ["workbook", "workbooks.listWorkbooks", {}],
      ] as const) {
        for (const paging of [{}, { page: 1, pageSize: 1, scope: "all" }]) {
          const filters = { ...options, ...paging };
          const legacy = await expectSameAnswer(
            client,
            name,
            {
              search: "chlorophyll",
              filter: "my",
              ...filters,
            },
            f.owner.cookie,
          );
          const current = await call(client, "search.globalSearch", {
            view,
            query: "chlorophyll",
            scope: "related",
            ...filters,
          });
          expect(legacy.status, name).toBe(200);
          expect(current.structuredContent, name).toEqual({
            result: { view, data: legacy.body },
          });
          if (view === "macro")
            expect(JSON.stringify(current.structuredContent)).not.toContain('"code":');
        }
      }
    });
  });
  it("keeps group members, hidden bindings and calibration procedures out of summaries", async () => {
    const { owner, iot } = await fixtures();
    await withClients([owner.token], async (client) => {
      const group = await call(client, "iot.getIotDeviceGroup", { groupId: iot.group.id });
      expect(group.structuredContent).toMatchObject({
        result: { id: iot.group.id, memberCount: 1 },
      });
      expect(group.structuredContent).not.toHaveProperty("result.members");

      const bindings = await call(client, "iot.listDeviceExperiments", { deviceId: iot.device.id });
      expect(bindings.structuredContent).toMatchObject({ result: [{ id: iot.experiment.id }] });

      const summaries = await call(client, "iot.listCalibrationDefinitions", { family: "minipar" });
      expect(summaries.structuredContent).toMatchObject({ result: [{ id: iot.definition.id }] });
      for (const field of ["captureProcedure", "script", "outputSchema", "minFirmwareVersion"]) {
        expect(summaries.structuredContent).not.toHaveProperty(`result.0.${field}`);
      }
    });
  });
  async function relationFixtures(owner: Researcher, other: Researcher) {
    const term = "Field " + crypto.randomUUID();
    const organizationId = await app.createOrganization(term + " A", { visibility: "private" });
    const anotherId = await app.createOrganization(term + " B", { visibility: "private" });
    await app.addOrganizationMember(organizationId, owner.id, "owner");
    await app.addOrganizationMember(anotherId, other.id, "owner");
    // A second membership cannot override the resource's owning organization.
    await app.addOrganizationMember(anotherId, owner.id);
    const teamId = await app.createTeam(organizationId, "Field team");
    await app.createTeam(anotherId, "Field team");
    const { id: workbookId } = await app.createWorkbook({
      organizationId,
      createdBy: owner.id,
      visibility: "private",
      name: "Field log",
    });
    return { term, organizationId, anotherId, teamId, workbookId };
  }

  it("scopes organization and team choices to the researcher and the resource", async () => {
    const f = await fixtures();
    const { term, organizationId, anotherId, teamId, workbookId } = await relationFixtures(
      f.owner,
      f.other,
    );
    const personalId = await app.personalOrganizationId(f.owner.id);
    await withClients([f.owner.token, f.other.token], async (ownerMcp, otherMcp) => {
      const orgs = "sharing.searchGranteeOrganizations";
      const names = z.array(
        z.strictObject({ id: z.string(), name: z.string(), slug: z.string().nullable() }),
      );
      const query = { query: term, limit: 5 };
      const mine = await expectSameAnswer(ownerMcp, orgs, query, f.owner.cookie);
      const theirs = await expectSameAnswer(otherMcp, orgs, query, f.other.cookie);
      expect(names.parse(mine.body).map((row) => row.id)).toEqual([organizationId, anotherId]);
      expect(names.parse(theirs.body).map((row) => row.id)).toEqual([anotherId]);
      const all = await expectSameAnswer(ownerMcp, orgs, {}, f.owner.cookie);
      expect(names.parse(all.body).map((row) => row.id)).not.toContain(personalId);
      for (const name of [
        "organizations.getOrganization",
        "organizations.listOrganizationResources",
      ]) {
        const hidden = await expectSameAnswer(ownerMcp, name, { id: personalId }, f.owner.cookie);
        expect(hidden.status, name).toBe(404);
      }

      const teams = "organizations.listGranteeTeams";
      const input = { resourceType: "workbook", id: workbookId };
      const offered = await expectSameAnswer(ownerMcp, teams, input, f.owner.cookie);
      expect(offered.body).toEqual([
        { id: teamId, name: "Field team", organizationId, memberCount: 0 },
      ]);
      const denied = await expectSameAnswer(otherMcp, teams, input, f.other.cookie);
      expect(denied.status).toBe(404);
    });
  });
  it("publishes and accepts the web API's GUIDs in every path parameter", async () => {
    const { owner, workbook, version } = await fixtures();
    const guid = "11111111-1111-1111-1111-111111111111";
    await withClients([owner.token], async (client) => {
      for (const [name, field, rest] of [
        ["protocols.listCompatibleMacros", "id", {}],
        ["macros.listCompatibleProtocols", "id", {}],
        ["workbooks.listWorkbookVersions", "id", {}],
        ["workbooks.getWorkbookVersion", "id", { versionId: version.id }],
        ["workbooks.getWorkbookVersion", "versionId", { id: workbook.id }],
      ] as const) {
        const found = await client.callTool({
          name: TOOL_REGISTRY.find_operation.name,
          arguments: { query: name },
        });
        const { operations } = z
          .object({
            operations: z.tuple([
              z.object({ name: z.literal(name), inputSchema: z.record(z.string(), z.unknown()) }),
            ]),
          })
          .parse(found.structuredContent);
        const published = z.fromJSONSchema(operations[0].inputSchema);
        expect(published.safeParse({ ...rest, [field]: "nope" }).success).toBe(false);
        for (const value of [guid, crypto.randomUUID()]) {
          const input = { ...rest, [field]: value };
          expect(published.safeParse(input).success, `${name}.${field}`).toBe(true);
          const missing = await expectSameAnswer(client, name, input, owner.cookie);
          expect(missing.status, `${name}.${field}`).toBe(404);
        }
      }
    });
  });

  it("answers a published version with private sources as the web API does for a workbook reader", async () => {
    const f = await fixtures();
    const protocolCode = [{ sentinel: "frozen protocol code" }];
    const macroCode = "print('frozen macro code')";
    const protocol = await app.createProtocol({
      name: "Publisher's private protocol",
      code: protocolCode,
      createdBy: f.owner.id,
      visibility: "private",
    });
    const macro = await app.createMacro({
      name: "Publisher's private macro",
      code: macroCode,
      language: "python",
      createdBy: f.owner.id,
      visibility: "private",
    });
    const workbook = await app.createWorkbook({
      name: "Shared workbook with private sources",
      createdBy: f.owner.id,
      visibility: "public",
      cells: [
        { id: "measure", type: "protocol", payload: { protocolId: protocol.id, version: 1 } },
        { id: "analyse", type: "macro", payload: { macroId: macro.id, language: "python" } },
      ],
    });
    const published = await app.module.get(PublishVersionUseCase).execute(workbook.id, f.owner.id);
    assertSuccess(published);
    const { experiment } = await app.createExperiment({
      name: "Publisher's private experiment",
      userId: f.owner.id,
      visibility: "private",
    });
    await app.database
      .update(experiments)
      .set({ workbookId: workbook.id, workbookVersionId: published.value.id })
      .where(eq(experiments.id, experiment.id));

    for (const [operation, id] of [
      ["protocols.getProtocol", protocol.id],
      ["macros.getMacro", macro.id],
      ["experiments.getExperiment", experiment.id],
    ] as const) {
      expect((await rest(operation, { id }, f.owner.cookie)).status, operation).toBe(200);
      expect((await rest(operation, { id }, f.other.cookie)).status, operation).toBe(403);
    }

    await withClients([f.other.token], async (otherMcp) => {
      const listed = await expectSameAnswer(
        otherMcp,
        "workbooks.listWorkbooks",
        {},
        f.other.cookie,
      );
      expect(listed.status).toBe(200);
      // OJD-2884: the web API can count an experiment the reader cannot open. Assert parity
      // above and the field's presence here so the eventual count correction can pass.
      const rows = z.array(z.object({ id: z.string(), experimentCount: z.number().optional() }));
      const row = rows.parse(listed.body).find(({ id }) => id === workbook.id);
      expect(row?.experimentCount).toEqual(expect.any(Number));
      const page = await expectSameAnswer(
        otherMcp,
        "workbooks.listWorkbooks",
        { search: "Shared workbook", page: 1 },
        f.other.cookie,
      );
      expect(page.status).toBe(200);
      expect(z.object({ items: rows }).parse(page.body).items).toContainEqual(row);
      const versions = await expectSameAnswer(
        otherMcp,
        "workbooks.listWorkbookVersions",
        { id: workbook.id },
        f.other.cookie,
      );
      expect(versions.status).toBe(200);
      expect(versions.body).toContainEqual(expect.objectContaining({ id: published.value.id }));
      const version = await expectSameAnswer(
        otherMcp,
        "workbooks.getWorkbookVersion",
        { id: workbook.id, versionId: published.value.id },
        f.other.cookie,
      );
      expect(version.status).toBe(200);
      expect(version.body).toMatchObject({
        id: published.value.id,
        entitySnapshots: {
          protocols: { [protocol.id]: { code: protocolCode } },
          macros: { [macro.id]: { code: macroCode } },
        },
      });
    });
  });

  it("keeps refusing the MCP token at every enrolled REST route", async () => {
    const f = await fixtures();
    for (const { name } of httpReads) {
      // Authentication must precede input validation, even for newly added paths.
      const route = getOpenAPIMeta(getProcedureContractOrThrow(contract, name.split(".")));
      if (!route?.path) throw new Error(name);
      const path = route.path.replace(/\{[^}]+\}/g, () => crypto.randomUUID());
      await app.get(path).set("Authorization", `Bearer ${f.owner.token}`).expect(401);
      for (const forged of [f.owner.id, randomBytes(32).toString("base64url")]) {
        await app.get(path).set("x-openjii-operation-dispatch", forged).expect(401);
        await app
          .get(path)
          .set("Authorization", `Bearer ${f.owner.token}`)
          .set("x-openjii-operation-dispatch", forged)
          .expect(401);
      }
    }
    app.afterEach();
  });

  it("runs a read as the token's researcher alone, whatever else the MCP request carries", async () => {
    const f = await fixtures();
    const expected = await rest("protocols.listProtocols", {}, f.owner.cookie);
    const resource = new URL(MCP_PATH, await app.application.getUrl());
    const client = new Client(
      { name: "operation-catalogue-spec", version: "1.0" },
      { versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" } },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(resource, {
          requestInit: {
            headers: {
              Authorization: `Bearer ${f.owner.token}`,
              Cookie: f.other.cookie,
              "x-api-key": "jii_not_a_key",
            },
          },
        }),
      );
      app.sessionLookup.mockClear();
      const listed = await call(client, "protocols.listProtocols", {});
      expect(listed.structuredContent).toEqual({ result: expected.body });
      const versions = await call(client, "workbooks.listWorkbookVersions", { id: f.workbook.id });
      expect(versions.isError).not.toBe(true);
      expect(app.sessionLookup).not.toHaveBeenCalled();
    } finally {
      await client.close();
      app.afterEach();
    }
  });

  it("gives the read the MCP request's log id", async () => {
    const userId = await app.createTestUser();
    // An MCP request keeps only a well-formed trace root as its log id.
    const traceRoot = `1-${randomBytes(4).toString("hex")}-${randomBytes(12).toString("hex")}`;
    const server = app.module.get(HttpAdapterHost).httpAdapter.getHttpServer() as Server;
    const seen: unknown[] = [];
    const record = (request: IncomingMessage) => {
      if (request.url?.startsWith("/api/v1/")) seen.push((request as { id?: unknown }).id);
    };
    server.on("request", record);
    const client = new Client(
      { name: "operation-catalogue-spec", version: "1.0" },
      { versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" } },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(MCP_PATH, await app.application.getUrl()), {
          requestInit: {
            headers: {
              Authorization: `Bearer ${await tokenFor(userId)}`,
              "x-amzn-trace-id": `Root=${traceRoot};Sampled=1`,
            },
          },
        }),
      );
      const listed = await call(client, "workbooks.listWorkbooks", {});
      expect(listed.isError).not.toBe(true);
      expect(seen).toEqual([traceRoot]);
    } finally {
      server.off("request", record);
      await client.close();
    }
  });

  it("answers concurrent calls from two researchers each as their own", async () => {
    const f = await fixtures();
    await withClients([f.owner.token, f.other.token], async (ownerMcp, otherMcp) => {
      const input = { id: f.workbook.id };
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          call(index % 2 === 0 ? ownerMcp : otherMcp, "workbooks.listWorkbookVersions", input),
        ),
      );
      results.forEach((result, index) => {
        if (index % 2 === 0) {
          expect(result.structuredContent).toMatchObject({ result: [{ id: f.version.id }] });
        } else {
          expect(result.isError).toBe(true);
        }
      });
    });
  });

  it("sends the read only validated input and refuses the rest before dispatch", async () => {
    const user = await app.createTestUser();
    const server = app.module.get(HttpAdapterHost).httpAdapter.getHttpServer() as Server;
    const inner: string[] = [];
    const record = (request: IncomingMessage) => {
      if (request.url?.startsWith("/api/v1/")) inner.push(request.url);
    };
    server.on("request", record);
    try {
      await withClients([await tokenFor(user)], async (client) => {
        const sorted = await call(client, "protocols.listProtocols", {
          sort: [{ field: "name", direction: "asc", injected: "sentinel-extra-key" }],
        });
        expect(sorted.isError).not.toBe(true);
        expect(inner).toHaveLength(1);
        expect(inner[0]).toContain("sort%5B0%5D%5Bfield%5D=name");
        expect(inner[0]).not.toContain("sentinel-extra-key");
        expect(inner[0]).not.toContain("injected");

        const name = "protocols.listProtocols";
        for (const [input, hint] of [
          [{ page: "private-value" }, "Check `page`"],
          [{ pageSize: 500 }, "Check `pageSize`"],
          [{ search: "private-value".repeat(900) }, "8192 bytes. Shorten `search`"],
          [{ sort: [{ field: "private-value", direction: "private-value" }] }, "Check `sort`"],
        ] as const) {
          for (const refused of [
            await call(client, name, input),
            await client.callTool({ name: operationToolName(name), arguments: input }),
          ]) {
            expect(refused.isError).toBe(true);
            expect(refused.structuredContent).toBeUndefined();
            expect(JSON.stringify(refused.content)).toContain(hint);
            expect(JSON.stringify(refused)).not.toMatch(
              /private-value|→ at|Too big|Invalid option/,
            );
          }
        }
        expect(inner).toHaveLength(1);
      });
    } finally {
      server.off("request", record);
    }
  });

  it("finds reads with their schemas and refuses unknown reads and invalid input by field", async () => {
    const user = await app.createTestUser();
    await withClients([await tokenFor(user)], async (client) => {
      const find = (query: string) =>
        client.callTool({ name: TOOL_REGISTRY.find_operation.name, arguments: { query } });
      const exact = await find("workbooks.listWorkbooks");
      const inputSchema = contract.workbooks.listWorkbooks["~orpc"].inputSchemas?.[0];
      if (!(inputSchema instanceof z.ZodObject))
        throw new Error("Missing workbook list input schema");
      expect(exact.isError).not.toBe(true);
      expect(exact.structuredContent).toEqual({
        operations: [
          {
            name: "workbooks.listWorkbooks",
            description: enrolledOperation("workbooks.listWorkbooks").description,
            inputSchema: z.toJSONSchema(inputSchema, { io: "input" }),
            outputSchema: enrolledOperation("workbooks.listWorkbooks").outputSchema,
          },
        ],
      });
      expect(exact.content).toEqual([
        { type: "text", text: JSON.stringify(exact.structuredContent) },
      ]);
      const compatible = z
        .object({ operations: z.array(z.object({ name: z.string() })) })
        .parse((await find("macros compatible with a protocol")).structuredContent);
      expect(compatible.operations[0].name).toBe("protocols.listCompatibleMacros");
      expect((await find("delete")).structuredContent).toEqual({ operations: [] });

      for (const name of [
        "private-operation-marker",
        "protocols.deleteProtocol",
        "experiments.watchExperimentTables",
        "iot.getIotDevice",
      ]) {
        expectToolRefusal(
          await call(client, name, {}),
          "That is not a read this tool can run. Use find_operation to find one.",
        );
      }
      for (const [name, input, field] of [
        [
          "workbooks.getWorkbookVersion",
          { id: crypto.randomUUID(), versionId: "nope" },
          "versionId",
        ],
        ["protocols.listProtocols", { pageSize: 500 }, "pageSize"],
        ["macros.listMacros", { language: "fortran" }, "language"],
      ] as const) {
        const refused = await call(client, name, input);
        expect(refused.isError, name).toBe(true);
        const [issue] = z
          .array(z.object({ type: z.literal("text"), text: z.string() }))
          .length(1)
          .parse(refused.content);
        expect(issue.text, name).toContain(field);
      }
    });
  });
});
