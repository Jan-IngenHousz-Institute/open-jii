import { ForbiddenException } from "@nestjs/common";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { onTestFinished } from "vitest";
import { z } from "zod";

import { isPublished, isQuery } from "@repo/api/shared/publication";
import { MCP_SCOPES, mcpResource, agentWritesEnabled } from "@repo/auth/mcp";
import {
  agentWrites,
  experimentDashboards,
  experimentJoinRequests,
  experiments,
  protocols,
  macros,
  oauthClients,
  oauthConsents,
  workbooks,
  workbookVersions,
  eq,
} from "@repo/database";
import { API_POLICY, API_READ, API_WRITE } from "@repo/mcp/tool-registry";

import { GetExperimentDataUseCase } from "../../../../../experiments/application/use-cases/experiment-data/get-experiment-data/get-experiment-data";
import { ResourceDeletedNotifier } from "../../../../../notifications/application/services/resource-deleted-notifier";
import {
  nonDelegableOperations,
  reviewedDelegatedOperations,
} from "../../../../../test/mcp/delegated-inventory";
import { protocolEras, useMcpHarness } from "../../../../../test/mcp/mcp-harness";
import { checkDotted, checkInventory, published } from "../../../../../test/mcp/published-coverage";
import { InternalOperationDispatch } from "../dispatch/internal-operation-dispatch";
import { contractOperations } from "./contract-operations";
import { OperationCatalogue } from "./operation-catalogue";
import { operationToolName } from "./operation-name";

const { app, tokenFor } = useMcpHarness();
type Era = (typeof protocolEras)[number];

async function researcher(era: Era, write = true, flag = false) {
  const email = (flag ? "delete-on-" : "delete-off-") + crypto.randomUUID() + "@example.com";
  const userId = await app.createTestUser({ email });
  const clientId = crypto.randomUUID();
  const scopes = [MCP_SCOPES.read, API_READ, ...(write ? [MCP_SCOPES.write, API_WRITE] : [])];
  await app.database
    .insert(oauthClients)
    .values({ clientId, name: "Local API test", redirectUris: [] });
  const [consent] = await app.database
    .insert(oauthConsents)
    .values({
      userId,
      clientId,
      scopes,
      resources: [mcpResource],
      writePolicyVersion: API_POLICY,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .returning();
  const token = await tokenFor(userId, {
    azp: clientId,
    scope: scopes.join(" "),
    openjii_grant_id: consent.id,
    openjii_grant_version: consent.writeGrantVersion,
  });
  const client = await connectMcpClient(app.application, { era, token });
  onTestFinished(async () => {
    await client.close();
    await app.database.delete(oauthClients).where(eq(oauthClients.clientId, clientId));
  });
  return {
    userId,
    email,
    clientId,
    consent,
    client,
    call: (name: string, input: Record<string, unknown>, legacy = false) =>
      client.callTool(
        legacy
          ? { name: "call_operation", arguments: { name, input } }
          : { name: operationToolName(name), arguments: input },
      ),
  };
}

it.each(protocolEras)(
  "round-trips the %s published catalogue and resolves nested schemas",
  async (era) => {
    for (const write of [true, false]) {
      const { client } = await researcher(era, write);
      const listing = await client.listTools();
      const schema = z.record(z.string(), z.unknown());
      const tools = z
        .array(z.object({ name: z.string(), inputSchema: schema, outputSchema: schema.optional() }))
        .parse(JSON.parse(JSON.stringify(listing.tools)));
      const expected = published.filter(
        ({ name, read, stream }) =>
          reviewedDelegatedOperations.includes(name) &&
          (stream ? era === "modern" : read || (write && agentWritesEnabled)),
      );
      checkInventory(
        tools.map((t) => t.name),
        expected,
      );
      for (const tool of tools) {
        expect(tool.inputSchema.type, tool.name).toBe("object");
        for (const key of ["anyOf", "oneOf", "allOf"]) {
          expect.soft(tool.inputSchema, tool.name).not.toHaveProperty(key);
        }
        expect(() => z.fromJSONSchema(tool.inputSchema), tool.name).not.toThrow();
        const output = tool.outputSchema;
        if (output) expect(output, tool.name).not.toHaveProperty("properties.result.$schema");
        if (output) expect(() => z.fromJSONSchema(output), tool.name).not.toThrow();
      }
      const search = tools.find((t) => t.name === "search_globalSearch");
      if (!search) throw new Error("Missing search schema");
      expect(z.fromJSONSchema(search.inputSchema).safeParse({ view: "device" }).success).toBe(true);
      const protocol = tools.find((t) => t.name === "protocols_getProtocol");
      if (!protocol) throw new Error("Missing protocol schema");
      expect(protocol.outputSchema).toHaveProperty("$defs");
      expect(JSON.stringify(protocol.outputSchema)).toContain("#/$defs/");
    }
  },
);

describe.each(protocolEras)("published operations over %s", (era) => {
  it.each([false, true])(
    "refuses valid join-code and account deletion requests before dispatch or reservation with write consent %s",
    async (write) => {
      const actor = await researcher(era, write);
      const dispatch = app.module.get(InternalOperationDispatch);
      const execute = vi
        .spyOn(dispatch, "execute")
        .mockRejectedValue(new Error("unexpected dispatch"));
      const id = crypto.randomUUID();
      try {
        for (const [name, input] of [
          ["experiments.getJoinCode", { id }],
          ["experiments.createJoinCode", { id, expiresIn: "7d" }],
          ["users.deleteUser", { id: actor.userId }],
        ] as const) {
          await expect(actor.call(name, input)).rejects.toThrow("not found");
          const denied = await actor.call(name, input, true);
          expect(denied.isError).toBe(true);
          expect(denied.content).toEqual([{ type: "text", text: "Forbidden" }]);
        }
        expect(execute).not.toHaveBeenCalled();
        expect(
          await app.database
            .select()
            .from(agentWrites)
            .where(eq(agentWrites.clientId, actor.clientId)),
        ).toEqual([]);
      } finally {
        execute.mockRestore();
      }
    },
  );

  it.each([false, true])(
    "routes generated and dotted calls with write consent %s",
    async (write) => {
      const { client } = await researcher(era, write);
      const reached: string[] = [];
      // Observe the selected encoder after the live grant check. Stop before any
      // change receipt, internal HTTP request or provider call, even on a regression.
      const probes = app.module.get(OperationCatalogue).api.map((operation) =>
        vi.spyOn(operation, "encode").mockImplementation(() => {
          reached.push(operation.method + " " + operation.path);
          throw new ForbiddenException();
        }),
      );
      try {
        for (const { name, wire, method, path, read, stream } of published) {
          // Modern watches use a separate streaming tool, covered by table-watch.
          const allowed =
            reviewedDelegatedOperations.includes(name) &&
            !stream &&
            (read || (write && agentWritesEnabled));
          await checkDotted(client, name, allowed);
          const dotted = { name: "call_operation", arguments: { name, input: {} } };
          if (nonDelegableOperations.includes(name)) {
            await expect(client.callTool({ name: wire, arguments: {} })).rejects.toThrow(
              "not found",
            );
          }
          const requests = allowed ? [{ name: wire, arguments: {} }, dotted] : [dotted];
          for (const request of requests) {
            const result = await client.callTool(request);
            const label = request.name + " → " + name;
            expect(reached.splice(0), label).toEqual(
              allowed ? [method.toUpperCase() + " " + path] : [],
            );
            expect(result.isError, label).toBe(true);
          }
        }
      } finally {
        for (const probe of probes) probe.mockRestore();
      }
    },
    60_000,
  );
});

it.each(protocolEras)(
  "matches the authenticated requester's own join request on %s",
  async (era) => {
    const actor = await researcher(era, false);
    const other = await researcher(era, false);
    const {
      experiment: { id },
    } = await app.createExperiment({
      userId: other.userId,
      name: "Public research",
      visibility: "public",
    });
    await app.database
      .insert(experimentJoinRequests)
      .values({ experimentId: id, userId: actor.userId, message: "Field notes" });
    const name = "experiments.getMyJoinRequest";
    const path = "/api/v1/experiments/" + id + "/join-requests/me";
    const web = await app.get(path).withAuth(actor.userId, actor.email).expect(200);
    await app.get(path).withAuth(other.userId, other.email).expect(404);
    app.afterEach();
    for (const legacy of [false, true]) {
      expect((await actor.call(name, { id }, legacy)).structuredContent).toEqual({
        result: web.body as unknown,
        ...(!legacy && { status: 200 }),
      });
      const refused = await other.call(name, { id }, legacy);
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused)).not.toContain(actor.email);
    }
    await app.database.delete(oauthConsents).where(eq(oauthConsents.id, actor.consent.id));
    expect((await actor.call(name, { id }, true)).isError).toBe(true);
  },
);

it.each(protocolEras)(
  "uses the native dashboard PATCH and workbook defaults, and rechecks %s consent",
  async (era) => {
    const actor = await researcher(era);
    const other = await researcher(era);
    const readOnly = await researcher(era, false);
    const {
      experiment: { id },
    } = await app.createExperiment({ userId: actor.userId, name: "Research" });
    const [dashboard] = await app.database
      .insert(experimentDashboards)
      .values({ experimentId: id, name: "Initial", createdBy: actor.userId })
      .returning();
    const args = { id, dashboardId: dashboard.id, name: "API change" };
    const name = "experiments.updateExperimentDashboard";
    const path = "/api/v1/experiments/" + id + "/dashboards/" + dashboard.id;
    const web = await app
      .patch(path)
      .withAuth(actor.userId, actor.email)
      .send({ name: args.name })
      .expect(200);
    await app.patch(path).withAuth(other.userId, other.email).send({ name: "Denied" }).expect(403);
    app.afterEach();
    expect((await readOnly.call(name, args, true)).isError).toBe(true);
    if (agentWritesEnabled) {
      const refusal = await other.call(name, args);
      expect(refusal.isError).toBe(true);
      expect(JSON.stringify(refusal.content)).toContain("FORBIDDEN");
    }
    if (!agentWritesEnabled) {
      await expect(actor.call(name, args)).rejects.toThrow("not found");
      expect((await actor.call(name, args, true)).isError).toBe(true);
      return;
    }
    const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
    const result = await actor.call(name, { ...args, name: "Via MCP", extra: "omit" });
    expect(dispatch.mock.calls.at(-1)?.[0].body).toBe(JSON.stringify({ name: "Via MCP" }));
    expect(web.body).toMatchObject({ name: args.name, id: dashboard.id });
    expect(result.structuredContent).toMatchObject({
      result: { name: "Via MCP", id: dashboard.id },
      status: 200,
    });
    expect(
      (await actor.call(name, { ...args, name: "Via compatibility" }, true)).structuredContent,
    ).toMatchObject({ result: { name: "Via compatibility" } });
    const input = { name: "Workbook without visibility" };
    const baseline = await app
      .post("/api/v1/workbooks")
      .withAuth(actor.userId, actor.email)
      .send(input)
      .expect(201);
    app.afterEach();
    expect(baseline.body).toMatchObject({ visibility: "public" });
    for (const dotted of [false, true]) {
      const created = await actor.call(
        "workbooks.createWorkbook",
        { ...input, extra: "omit" },
        dotted,
      );
      expect(dispatch.mock.calls.at(-1)?.[0].body).toBe(JSON.stringify(input));
      expect(created.structuredContent).toMatchObject({
        result: { ...input, visibility: "public" },
        ...(!dotted && { status: 201 }),
      });
    }
    expect(
      await app.database.select().from(workbooks).where(eq(workbooks.createdBy, actor.userId)),
    ).toHaveLength(3);
    await app.database
      .update(oauthConsents)
      .set({ writeGrantVersion: actor.consent.writeGrantVersion + 1 })
      .where(eq(oauthConsents.id, actor.consent.id));
    await expect(actor.call(name, args)).rejects.toThrow("not found");
    expect((await actor.call(name, args, true)).isError).toBe(true);
    expect(
      await app.database
        .select()
        .from(experimentDashboards)
        .where(eq(experimentDashboards.id, dashboard.id)),
    ).toMatchObject([{ name: "Via compatibility" }]);
    expect(
      await app.database.select().from(agentWrites).where(eq(agentWrites.clientId, actor.clientId)),
    ).toHaveLength(4);
  },
);

it.runIf(agentWritesEnabled).each(protocolEras)(
  "honors native per-researcher deletion flags and attachment rules on %s",
  async (era) => {
    const notify = vi
      .spyOn(app.module.get(ResourceDeletedNotifier), "notify")
      .mockResolvedValue(undefined);
    onTestFinished(() => {
      notify.mockRestore();
    });
    const off = await researcher(era, true, false);
    const on = await researcher(era, true, true);
    async function check(
      actor: typeof on,
      kind: "experiment" | "workbook" | "macro" | "protocol",
      fixture: () => Promise<string>,
      status: number,
    ) {
      const apiId = await fixture();
      const mcpId = await fixture();
      const path = "/api/v1/" + kind + "s/";
      await app
        .delete(path + apiId)
        .withAuth(actor.userId, actor.email)
        .expect(status);
      app.afterEach();
      const name = kind + "s.delete" + kind.charAt(0).toUpperCase() + kind.slice(1);
      const response = await actor.call(name, { id: mcpId });
      if (status === 204) {
        expect(response.structuredContent).toEqual({ result: null, status: 204 });
        const dotted = await actor.call(name, { id: await fixture() }, true);
        expect(dotted.structuredContent).toEqual({ result: null });
      } else {
        expect(response.isError).toBe(true);
        expect(JSON.stringify(response.content)).toContain(
          status === 403 ? "FORBIDDEN" : "CONFLICT",
        );
      }
      const table = {
        experiment: experiments,
        workbook: workbooks,
        macro: macros,
        protocol: protocols,
      }[kind];
      for (const id of [apiId, mcpId]) {
        const saved = await app.database
          .select({ id: table.id })
          .from(table)
          .where(eq(table.id, id));
        expect(saved).toHaveLength(status === 204 ? 0 : 1);
      }
    }
    const trial = async (owner: typeof on) =>
      (await app.createExperiment({ userId: owner.userId, name: crypto.randomUUID() })).experiment
        .id;
    const book = async (owner: typeof on, attachment?: typeof on) => {
      const { id } = await app.createWorkbook({
        createdBy: owner.userId,
        name: crypto.randomUUID(),
      });
      if (attachment) {
        const experimentId = await trial(attachment);
        await app.database
          .update(experiments)
          .set({ workbookId: id })
          .where(eq(experiments.id, experimentId));
      }
      return id;
    };
    for (const kind of ["macro", "protocol"] as const) {
      const fixture = async (owner: typeof on) => {
        const data = { createdBy: owner.userId, name: crypto.randomUUID() };
        return (kind === "macro" ? await app.createMacro(data) : await app.createProtocol(data)).id;
      };
      await check(off, kind, () => fixture(off), 403);
      await check(on, kind, () => fixture(off), 403);
      await check(on, kind, () => fixture(on), 204);
    }
    await check(off, "experiment", () => trial(off), 403);
    await check(on, "experiment", () => trial(off), 403);
    await check(on, "experiment", () => trial(on), 204);
    await check(off, "workbook", () => book(off), 204);
    await check(off, "workbook", () => book(off, off), 409);
    await check(on, "workbook", () => book(on, on), 204);
    await check(on, "workbook", () => book(on, off), 409);
  },
);

it.each(protocolEras)(
  "does not upgrade a %s grant based on a scope or version alone",
  async (era) => {
    const actor = await researcher(era);
    const input = { name: "Must not exist" };
    const name = "workbooks.createWorkbook";
    for (const change of [
      { writePolicyVersion: 2 },
      { writePolicyVersion: API_POLICY, scopes: [MCP_SCOPES.read, MCP_SCOPES.write] },
      { writePolicyVersion: API_POLICY, scopes: [MCP_SCOPES.read, MCP_SCOPES.write, API_READ] },
    ]) {
      await app.database
        .update(oauthConsents)
        .set(change)
        .where(eq(oauthConsents.id, actor.consent.id));
      expect(
        (await actor.client.listTools()).tools.some((t) => t.name === operationToolName(name)),
      ).toBe(false);
      expect((await actor.call(name, input, true)).isError).toBe(true);
    }
    expect(
      await app.database.select().from(workbooks).where(eq(workbooks.createdBy, actor.userId)),
    ).toHaveLength(0);
  },
);

it.each(protocolEras)("resolves recursive %s results", async (era) => {
  const actor = await researcher(era, false);
  const code = [{ group: [{ readings: [1, null, true, "ok"] }] }];
  const { id } = await app.createProtocol({
    createdBy: actor.userId,
    name: crypto.randomUUID(),
    code,
  });
  const result = await actor.call("protocols.getProtocol", { id });
  expect(result.structuredContent).toMatchObject({ result: { id, code } });
  const tool = (await actor.client.listTools()).tools.find(
    (t) => t.name === "protocols_getProtocol",
  );
  const schema = z
    .record(z.string(), z.unknown())
    .parse(JSON.parse(JSON.stringify(tool?.outputSchema)));
  expect(z.fromJSONSchema(schema).safeParse(result.structuredContent).success).toBe(true);
});

it.each(protocolEras)("leaves API page ordering to the native handler on %s", async (era) => {
  const actor = await researcher(era, false);
  const {
    experiment: { id },
  } = await app.createExperiment({ userId: actor.userId, name: "Native ordering" });
  await app.store.insert({
    table: "measurements",
    format: "JSONEachRow",
    values: [
      {
        experiment_id: id,
        id: 1,
        user_id: actor.userId,
        timestamp: "2026-10-19 13:00:00",
        processed_timestamp: "2026-10-19 13:00:03",
        device_name: "fixture",
        questions_data: {},
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2026-10-19 13:00:04",
      },
    ],
  });
  const execute = vi.spyOn(app.module.get(GetExperimentDataUseCase), "execute");
  const dispatch = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
  const body = { tableName: "raw_data", page: 1, pageSize: 3 };
  for (const [name, input] of [
    ["experiments.getExperimentData", { id, ...body, extra: "omit" }],
    [
      "experiments.queryExperimentData",
      { params: { id, extra: "omit" }, query: { extra: "omit" }, body: { ...body, extra: "omit" } },
    ],
  ] as const) {
    for (const legacy of [false, true]) {
      execute.mockClear();
      const response = await actor.call(name, input, legacy);
      expect(response.isError).toBeFalsy();
      expect(execute).toHaveBeenCalledOnce();
      const [request] = dispatch.mock.calls.at(-1) ?? [];
      expect(request?.path).not.toContain("extra");
      if (request?.method === "POST") expect(JSON.parse(request.body ?? "null")).toEqual(body);
      const [experiment, user, query] = execute.mock.calls[0];
      expect([experiment, user]).toEqual([id, actor.userId]);
      expect(query).toMatchObject(body);
      expect(response.structuredContent).toMatchObject({ result: [{ page: 1, totalRows: 1 }] });
      expect(response.structuredContent).not.toHaveProperty("result.0.nextPage");
      expect(response.structuredContent).not.toHaveProperty("result.0.totalsSource");
      expect(query.orderBy).toBeUndefined();
      expect(query.orderDirection).toBeUndefined();
    }
  }
});

it.each(protocolEras)("retains only the declared table header on %s", async (era) => {
  const actor = await researcher(era, false);
  const {
    experiment: { id },
  } = await app.createExperiment({ userId: actor.userId, name: "Table sources" });
  const web = await app
    .get("/api/v1/experiments/" + id + "/tables")
    .withAuth(actor.userId, actor.email)
    .expect(200);
  app.afterEach();
  const result = await actor.call("experiments.getExperimentTables", { id });
  expect(web.headers["x-data-source"]).toBe("store");
  expect(result.structuredContent).toEqual({
    status: 200,
    headers: { "x-data-source": web.headers["x-data-source"] },
    result: web.body as unknown,
  });
  const compatibility = await actor.call("experiments.getExperimentTables", { id }, true);
  expect(compatibility.structuredContent).toEqual({ result: web.body as unknown });
});

it.runIf(agentWritesEnabled).each(protocolEras)(
  "matches the native revision conflict on %s",
  async (era) => {
    const actor = await researcher(era);
    const { id } = await app.createWorkbook({ createdBy: actor.userId, name: "Revision test" });
    const name = "workbooks.updateWorkbook";
    const request = { name: "Updated", expectedRevision: "1" };
    const first = await actor.call(name, { id, ...request });
    expect(first.structuredContent).toMatchObject({ status: 200, result: { revision: "2" } });
    const path = "/api/v1/workbooks/" + id;
    const web = await app.patch(path).withAuth(actor.userId, actor.email).send(request).expect(409);
    app.afterEach();
    expect(web.body).toMatchObject({ code: "stale_source" });
    const conflict = await actor.call(name, { id, ...request });
    expect(conflict.isError).toBe(true);
    const text = z.array(z.object({ text: z.string() })).parse(conflict.content)[0].text;
    expect(JSON.parse(text)).toMatchObject({ data: { status: 409, code: "stale_source" } });
    const read = await actor.call("workbooks.getWorkbook", { id });
    expect(read.structuredContent).toMatchObject({
      status: 200,
      result: { revision: "2", name: "Updated" },
    });
  },
);

it.each(protocolEras)(
  "keeps basic exclusions separate from publication across %s grant changes",
  async (era) => {
    const marked = contractOperations().filter(
      ({ procedure }) =>
        !isPublished(procedure) ||
        "nonDelegable" in procedure["~orpc"].meta ||
        "excludedFromBasicReads" in procedure["~orpc"].meta,
    );
    expect(marked.some(({ procedure }) => isPublished(procedure))).toBe(true);
    expect(marked.some(({ procedure }) => !isPublished(procedure))).toBe(true);
    const actor = await researcher(era, false);
    const basic = await connectMcpClient(app.application, {
      era,
      token: await tokenFor(actor.userId, { azp: actor.clientId }),
    });
    onTestFinished(() => basic.close());
    // A refused lookup must never reach an external provider, even for an empty-input route.
    const dispatch = app.module.get(InternalOperationDispatch);
    const execute = vi
      .spyOn(dispatch, "execute")
      .mockRejectedValue(new Error("unexpected dispatch"));
    const get = vi.spyOn(dispatch, "get").mockRejectedValue(new Error("unexpected dispatch"));
    try {
      async function check(client: typeof basic, approved: boolean) {
        const tools = new Set((await client.listTools()).tools.map((t) => t.name));
        for (const { name, procedure } of marked) {
          const expected =
            approved && reviewedDelegatedOperations.includes(name) && isQuery(procedure);
          expect(tools.has(operationToolName(name)), name).toBe(expected);
          if (expected) {
            const found = await client.callTool({
              name: "find_operation",
              arguments: { query: name },
            });
            expect(found.structuredContent, name).toMatchObject({ operations: [{ name }] });
          } else {
            if (nonDelegableOperations.includes(name)) {
              if (client === basic || approved) {
                await checkDotted(client, name, false);
              } else {
                const revoked = await client.callTool({
                  name: "find_operation",
                  arguments: { query: name },
                });
                expect(revoked.isError).toBe(true);
                expect(revoked.structuredContent).toBeUndefined();
              }
              await expect(
                client.callTool({ name: operationToolName(name), arguments: {} }),
              ).rejects.toThrow("not found");
            }
            const denied = await client.callTool({
              name: "call_operation",
              arguments: { name, input: {} },
            });
            expect(denied.isError, name).toBe(true);
          }
        }
      }
      await check(basic, false);
      await check(actor.client, true);
      await app.database
        .update(oauthConsents)
        .set({ scopes: [MCP_SCOPES.read] })
        .where(eq(oauthConsents.id, actor.consent.id));
      await check(actor.client, false);
      await app.database.delete(oauthConsents).where(eq(oauthConsents.id, actor.consent.id));
      await check(actor.client, false);
      expect(execute).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    } finally {
      execute.mockRestore();
      get.mockRestore();
    }
  },
  30000,
);

it.runIf(agentWritesEnabled).each(protocolEras)(
  "rejects misplaced write controls before reservation over %s",
  async (era) => {
    const actor = await researcher(era);
    const {
      experiment: { id },
    } = await app.createExperiment({ userId: actor.userId, name: "Trial" });
    const workbook = await app.createWorkbook({ name: "Pinned", createdBy: actor.userId });
    const [pin] = await app.database
      .insert(workbookVersions)
      .values({ workbookId: workbook.id, version: 1, cells: [], createdBy: actor.userId })
      .returning();
    await app.database
      .update(experiments)
      .set({ workbookId: workbook.id, workbookVersionId: pin.id })
      .where(eq(experiments.id, id));
    const name = "experiments.addExperimentLocations";
    const input = { id, locations: [{ name: "Plot A", latitude: 50, longitude: 10 }] };
    const idempotencyKey = crypto.randomUUID();
    const execute = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
    const writes = () =>
      app.database.select().from(agentWrites).where(eq(agentWrites.clientId, actor.clientId));
    for (const dotted of [false, true]) {
      for (const response of [
        await actor.call(name, { ...input, idempotencyKey }, dotted),
        await actor.call(name, { ...input, expectedRevision: "1" }, dotted),
        await actor.call(
          "experiments.detachWorkbook",
          { id, expectedVersionId: crypto.randomUUID() },
          dotted,
        ),
      ]) {
        expect(response.isError).toBe(true);
        expect(response.structuredContent).toBeUndefined();
      }
    }
    expect(execute).not.toHaveBeenCalled();
    expect(await writes()).toHaveLength(0);
    expect(
      await app.database
        .select({ version: experiments.workbookVersionId })
        .from(experiments)
        .where(eq(experiments.id, id)),
    ).toEqual([{ version: pin.id }]);

    const add = () =>
      actor.client.callTool({
        name: "call_operation",
        arguments: { name, input, idempotencyKey },
      });
    expect((await add()).isError).not.toBe(true);
    expect((await add()).isError).toBe(true);
    expect(execute).toHaveBeenCalledOnce();
    expect(await writes()).toHaveLength(1);
  },
);

it.runIf(agentWritesEnabled).each(protocolEras)(
  "keeps location replacement on the managed PUT via %s tools",
  async (era) => {
    const actor = await researcher(era);
    const {
      experiment: { id },
    } = await app.createExperiment({ userId: actor.userId, name: "Original" });
    const patch = "experiments.updateExperiment";
    const put = "experiments.updateExperimentLocations";
    const tools = (await actor.client.listTools()).tools;
    expect(tools.find((tool) => tool.name === operationToolName(patch))?.description).toContain(
      "PUT /api/v1/experiments/{id}/locations",
    );
    for (const legacy of [false, true]) {
      const locations = [{ name: legacy ? "Second" : "First", latitude: 10, longitude: 10 }];
      const refused = await actor.call(patch, { id, name: "Changed", locations }, legacy);
      expect(refused.isError).toBe(true);
      const [saved] = await app.database.select().from(experiments).where(eq(experiments.id, id));
      expect(saved.name).toBe("Original");
      const updated = await actor.call(put, { id, locations }, legacy);
      expect(updated.structuredContent).toMatchObject({ result: locations });
    }
    const updated = await actor.call(patch, { id, name: "Edited" });
    expect(updated.structuredContent).toMatchObject({ result: { id, name: "Edited" } });
  },
);

it.runIf(agentWritesEnabled)(
  "records a signed-webhook guard refusal before its handler runs",
  async () => {
    const actor = await researcher("modern");
    const input = { items: [{ id: "sample", macro_id: crypto.randomUUID(), data: {} }] };
    for (const dotted of [true, false]) {
      const response = await actor.call("macros.executeMacroBatch", input, dotted);
      expect(response.isError).toBe(true);
      expect(JSON.stringify(response.content)).not.toContain("outcome unknown");
    }
    const writes = await app.database
      .select({ outcome: agentWrites.outcome })
      .from(agentWrites)
      .where(eq(agentWrites.clientId, actor.clientId));
    expect(writes).toEqual([{ outcome: "failed" }, { outcome: "failed" }]);
  },
);

it.runIf(agentWritesEnabled).each(protocolEras)(
  "omits locations from PATCH discovery but refuses it on both %s call paths",
  async (era) => {
    const actor = await researcher(era);
    const {
      experiment: { id },
    } = await app.createExperiment({ userId: actor.userId, name: "Trial" });
    const name = "experiments.updateExperiment";
    const tools = (await actor.client.listTools()).tools;
    const update = tools.find((t) => t.name === operationToolName(name));
    expect(update?.inputSchema.properties).toHaveProperty("name");
    expect(update?.inputSchema.properties).not.toHaveProperty("locations");
    const detail = await actor.client.callTool({
      name: "find_operation",
      arguments: { query: name },
    });
    expect(detail.structuredContent).toHaveProperty(
      "operations.0.inputSchema.properties.locations.not",
      {},
    );
    const execute = vi.spyOn(app.module.get(InternalOperationDispatch), "execute");
    for (const dotted of [false, true]) {
      const result = await actor.call(name, { id, name: "Must not change", locations: [] }, dotted);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
    }
    expect(execute).not.toHaveBeenCalled();
    const valid = await actor.call(name, { id, name: "Renamed" });
    expect(valid.structuredContent).toMatchObject({ result: { id, name: "Renamed" } });
  },
);

it.each(protocolEras)("refuses empty and dot segments before dispatch on %s", async (era) => {
  const actor = await researcher(era, false);
  const dispatch = vi
    .spyOn(app.module.get(InternalOperationDispatch), "execute")
    .mockRejectedValue(new Error("unexpected dispatch"));
  try {
    for (const code of ["", ".", ".."])
      for (const dotted of [true, false]) {
        const result = await actor.call("experiments.resolveJoinCode", { code }, dotted);
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain("Invalid input. Check the request path.");
      }
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    dispatch.mockRestore();
  }
});
