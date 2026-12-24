import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { agentWritesEnabled } from "@repo/auth/mcp";
import {
  agentWrites,
  eq,
  experimentDashboards,
  experiments,
  workbookVersions,
} from "@repo/database";

import { AttachWorkbookUseCase } from "../../../../../experiments/application/use-cases/attach-workbook/attach-workbook";
import { CreateExperimentUseCase } from "../../../../../experiments/application/use-cases/create-experiment/create-experiment";
import { ExperimentJoinRequestRepository } from "../../../../../experiments/core/repositories/experiment-join-request.repository";
import { ExperimentRepository } from "../../../../../experiments/core/repositories/experiment.repository";
import { CreateProtocolUseCase } from "../../../../../protocols/application/use-cases/create-protocol/create-protocol";
import { useMcpHarness } from "../../../../../test/mcp/mcp-harness";
import { connectWriteClient } from "../../../../../test/mcp/test-write-client";
import { AppError, failure, assertSuccess } from "../../../../utils/fp-utils";
import { operationToolName } from "../catalogue/operation-name";
import { InternalOperationDispatch } from "./internal-operation-dispatch";

const harness = useMcpHarness();
const { app } = harness;

it.skipIf(agentWritesEnabled)(
  "refuses a previously approved edit without reserving it when changes are disabled",
  async () => {
    const { client, clientId, userId, close } = await connectWriteClient(harness);
    try {
      const { id } = await app.createWorkbook({
        createdBy: userId,
        name: "Original",
        visibility: "private",
      });
      const name = "workbooks.updateWorkbook";
      const input = { id, name: "Edited", expectedRevision: "1" };
      const listing = await client.listTools();
      expect(
        listing.tools.find((t) => t.name === "call_operation")?.annotations?.readOnlyHint,
      ).toBe(true);
      expect(listing.tools.some((t) => t.name === operationToolName(name))).toBe(false);
      const denied = await client.callTool({ name: "call_operation", arguments: { name, input } });
      expect(denied.isError).toBe(true);
      expect(
        await app.database.select().from(agentWrites).where(eq(agentWrites.clientId, clientId)),
      ).toEqual([]);
      const read = await client.callTool({
        name: operationToolName("workbooks.getWorkbook"),
        arguments: { id },
      });
      expect(read.structuredContent).toMatchObject({ result: { name: "Original" } });
    } finally {
      await close();
    }
  },
);

describe.runIf(agentWritesEnabled)("conditional published API writes", () => {
  let connection: Awaited<ReturnType<typeof connectWriteClient>>;
  let userId: string;
  beforeEach(async () => {
    connection = await connectWriteClient(harness);
    userId = connection.userId;
  });
  afterEach(async () => {
    await connection.close();
    app.afterEach();
  });
  const receipts = () =>
    app.database.select().from(agentWrites).where(eq(agentWrites.clientId, connection.clientId));
  it("retains a failed macro result and blocks replay even on HTTP 200", async () => {
    const { id } = await app.createMacro({ createdBy: userId, name: "Empty input" });
    const request = {
      name: "call_operation",
      arguments: {
        name: "macros.executeMacro",
        input: { id, data: { sample: [] } },
        idempotencyKey: crypto.randomUUID(),
      },
    };
    const reply = await connection.client.callTool(request);
    expect(reply.structuredContent).toMatchObject({ result: { macro_id: id, success: false } });
    expect(await receipts()).toMatchObject([{ outcome: "failed" }]);
    const duplicate = await connection.client.callTool(request);
    expect(duplicate.isError).toBe(true);
    expect(JSON.stringify(duplicate.content)).toContain("idempotency_conflict");
    expect(await receipts()).toHaveLength(1);
    const direct = await connection.client.callTool({
      name: operationToolName("macros.executeMacro"),
      arguments: request.arguments.input,
    });
    expect(direct.structuredContent).toMatchObject({
      status: 200,
      result: { macro_id: id, success: false },
    });
    expect(await receipts()).toMatchObject([{ outcome: "failed" }, { outcome: "failed" }]);
  });

  it("rejects an oversized postal code before changing data and accepts a corrected retry", async () => {
    const name = "Bad postcode";
    const location = { name: "Plot", latitude: 10, longitude: 20, postalCode: "1".repeat(21) };
    const request = {
      name: "call_operation",
      arguments: {
        name: "experiments.createExperiment",
        input: { name, visibility: "private", locations: [location] },
        idempotencyKey: crypto.randomUUID(),
      },
    };
    const rows = () =>
      app.database
        .select({ id: experiments.id })
        .from(experiments)
        .where(eq(experiments.name, name));
    expect((await connection.client.callTool(request)).isError).toBe(true);
    await app
      .post(app.resolveOrpcPath(contract.experiments.createExperiment))
      .withAuth(userId, connection.email)
      .send(request.arguments.input)
      .expect(400);
    expect(await rows()).toEqual([]);
    location.postalCode = "1".repeat(20);
    const retry = await connection.client.callTool(request);
    expect(retry.isError).not.toBe(true);
    expect(await rows()).toHaveLength(1);
    expect(await receipts()).toMatchObject([{ outcome: "succeeded" }]);
  });

  it("keeps a dispatched key after an organization guard denial", async () => {
    const request = {
      name: "call_operation",
      arguments: {
        name: "workbooks.createWorkbook",
        input: { name: "Denied", organizationId: crypto.randomUUID() },
        idempotencyKey: crypto.randomUUID(),
      },
    };
    const denied = await connection.client.callTool(request);
    expect(denied.isError).toBe(true);
    expect(JSON.stringify(denied.content)).not.toContain("outcome unknown");
    const again = await connection.client.callTool(request);
    expect(JSON.stringify(again.content)).toContain("idempotency_conflict");
    expect(await receipts()).toMatchObject([{ outcome: "failed" }]);
  });

  it("keeps the key and pending receipt when the execution result is incomplete", async () => {
    const { id } = await app.createMacro({ createdBy: userId, name: "Empty input" });
    const dispatch = app.module.get(InternalOperationDispatch);
    const execute = dispatch.execute.bind(dispatch) as InternalOperationDispatch["execute"];
    const spy = vi.spyOn(dispatch, "execute").mockImplementationOnce(async (...args) => {
      await execute(...args);
      return { macro_id: id };
    });
    try {
      const request = {
        name: "call_operation",
        arguments: {
          name: "macros.executeMacro",
          input: { id, data: { sample: [] } },
          idempotencyKey: crypto.randomUUID(),
        },
      };
      const rejected = await connection.client.callTool(request);
      expect(JSON.stringify(rejected.content)).toContain("outcome unknown");
      const again = await connection.client.callTool(request);
      expect(JSON.stringify(again.content)).toContain("idempotency_conflict");
      expect(spy).toHaveBeenCalledOnce();
      expect(await receipts()).toMatchObject([{ outcome: "pending" }]);
    } finally {
      spy.mockRestore();
    }
  });

  it("retains a reservation when a confirmed create returns an incomplete workbook", async () => {
    const dispatch = app.module.get(InternalOperationDispatch);
    const execute = dispatch.execute.bind(dispatch) as InternalOperationDispatch["execute"];
    const spy = vi.spyOn(dispatch, "execute").mockImplementationOnce(async (...args) => {
      await execute(...args);
      return { id: crypto.randomUUID(), name: "private-marker", revision: "1" };
    });
    try {
      const request = {
        name: "call_operation",
        arguments: {
          name: "workbooks.createWorkbook",
          input: { name: "Created once", visibility: "private" },
          idempotencyKey: crypto.randomUUID(),
        },
      };
      const rejected = await connection.client.callTool(request);
      expect(rejected.isError).toBe(true);
      expect(JSON.stringify(rejected.content)).toContain("Do not repeat");
      expect(JSON.stringify(rejected)).not.toContain("private-marker");
      const again = await connection.client.callTool(request);
      expect(JSON.stringify(again.content)).toContain("idempotency_conflict");
      expect(spy).toHaveBeenCalledOnce();
      expect(await receipts()).toMatchObject([{ outcome: "succeeded" }]);
    } finally {
      spy.mockRestore();
    }
  });

  it("blocks replay after an HTTP 500 returned after committing", async () => {
    const create = app.module.get(CreateExperimentUseCase);
    const spy = vi.spyOn(create, "execute").mockImplementationOnce(async (...args) => {
      assertSuccess(await app.module.get(ExperimentRepository).create(...args));
      return failure(AppError.internal("Post-commit failure"));
    });
    try {
      const name = "Committed";
      const request = {
        name: "call_operation",
        arguments: {
          name: "experiments.createExperiment",
          input: { name, visibility: "private" },
          idempotencyKey: crypto.randomUUID(),
        },
      };
      const rejected = await connection.client.callTool(request);
      expect(rejected.isError).toBe(true);
      expect(JSON.stringify(rejected.content)).toContain("outcome unknown");
      expect(
        await app.database
          .select({ id: experiments.id })
          .from(experiments)
          .where(eq(experiments.name, name)),
      ).toHaveLength(1);
      const again = await connection.client.callTool(request);
      expect(again.isError).toBe(true);
      expect(JSON.stringify(again.content)).toContain("idempotency_conflict");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await receipts()).toMatchObject([{ outcome: "pending" }]);
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    ["an archived experiment", "experiments.updateExperiment", { name: "New name" }],
    ["a switched off deletion", "protocols.deleteProtocol", {}],
  ])("records the refusal of %s as failed and keeps its key", async (_, name, fields) => {
    const { experiment } = await app.createExperiment({
      name: "Archived",
      userId,
      status: "archived",
    });
    const protocol = await app.createProtocol({ name: "Kept", createdBy: userId });
    const { id } = name.startsWith("experiments.") ? experiment : protocol;
    const call = { name, input: { id, ...fields }, idempotencyKey: crypto.randomUUID() };
    const request = { name: "call_operation", arguments: call };

    const refused = await connection.client.callTool(request);
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatchObject([{ text: "Forbidden. The change was refused." }]);
    expect(await receipts()).toMatchObject([{ outcome: "failed" }]);
    const again = await connection.client.callTool(request);
    expect(JSON.stringify(again.content)).toContain("idempotency_conflict");

    const direct = await connection.client.callTool({
      name: operationToolName(name),
      arguments: call.input,
    });
    expect(direct.isError).toBe(true);
    expect(JSON.stringify(direct.content)).toContain("The change was refused.");
    expect(await receipts()).toMatchObject([{ outcome: "failed" }, { outcome: "failed" }]);
    const kept = await app.module.get(ExperimentRepository).findOne(experiment.id);
    assertSuccess(kept);
    expect(kept.value?.name).toBe("Archived");
  });

  it.each([400, 409])("records an undeclared %i as failed and blocks replay", async (status) => {
    const create = app.module.get(CreateProtocolUseCase);
    const refusal = status === 400 ? AppError.badRequest() : AppError.conflict();
    const spy = vi.spyOn(create, "execute").mockResolvedValueOnce(failure(refusal));
    try {
      const request = {
        name: "call_operation",
        arguments: {
          name: "protocols.createProtocol",
          input: { name: "Refused", family: "generic", code: [{}] },
          idempotencyKey: crypto.randomUUID(),
        },
      };
      const result = await connection.client.callTool(request);
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("The change was refused.");
      const replay = await connection.client.callTool(request);
      expect(replay.isError).toBe(true);
      expect(JSON.stringify(replay.content)).toContain("idempotency_conflict");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await receipts()).toMatchObject([{ outcome: "failed" }]);
    } finally {
      spy.mockRestore();
    }
  });

  it("recognizes missing protocol code as a validation refusal", async () => {
    await checkRefusal(
      "protocols.createProtocol",
      { name: "Missing code", family: "generic", code: null },
      "BAD_REQUEST",
      "protocol code",
    );
  });

  const creates = {
    "macros.createMacro": contract.macros.createMacro,
    "protocols.createProtocol": contract.protocols.createProtocol,
    "experiments.createExperiment": contract.experiments.createExperiment,
  };

  const operations = {
    "experiments.updateExperiment": contract.experiments.updateExperiment,
    "experiments.updateExperimentDashboard": contract.experiments.updateExperimentDashboard,
    "macros.updateMacro": contract.macros.updateMacro,
    "protocols.updateProtocol": contract.protocols.updateProtocol,
    "workbooks.updateWorkbook": contract.workbooks.updateWorkbook,
    "workbooks.publishWorkbookVersion": contract.workbooks.publishWorkbookVersion,
    "experiments.setWorkbookVersion": contract.experiments.setWorkbookVersion,
  };

  type Operation = keyof typeof operations;
  type Input = { id: string } & Record<string, string>;

  function web(name: Operation, { id, dashboardId = "", ...body }: Input) {
    const route = operations[name];
    const path = app.resolveOrpcPath(route, { id, dashboardId });
    const method = getOpenAPIMeta(route)?.method;
    const request =
      method === "PUT" ? app.put(path) : method === "PATCH" ? app.patch(path) : app.post(path);
    return request.withAuth(userId, connection.email).send(body);
  }

  function call(name: Operation, input: Input, idempotencyKey?: string) {
    return connection.client.callTool({
      name: "call_operation",
      arguments: { name, input, idempotencyKey },
    });
  }

  async function refused(name: Operation, input: Input, status: 403 | 409) {
    const response = await web(name, input).expect(status);
    app.afterEach();
    const agent = await connection.client.callTool({
      name: operationToolName(name),
      arguments: input,
    });
    expect(agent.isError).toBe(true);
    if (status === 409) {
      expect(response.body).toMatchObject({ code: "stale_source" });
      expect(JSON.stringify(agent.content)).toContain("stale_source");
    } else expect(JSON.stringify(agent.content)).toContain("FORBIDDEN");
  }

  it.each([
    "experiments.updateExperiment",
    "macros.updateMacro",
    "protocols.updateProtocol",
    "workbooks.updateWorkbook",
  ] as const)(
    "returns the full web edit and refuses stale and unauthorized saves for %s",
    async (name) => {
      const create = async (createdBy: string) => {
        const data = {
          name: "Private design",
          createdBy,
          visibility: "private" as const,
        };
        if (name === "experiments.updateExperiment")
          return (await app.createExperiment({ ...data, userId: createdBy })).experiment;
        if (name === "macros.updateMacro") return app.createMacro(data);
        if (name === "protocols.updateProtocol") return app.createProtocol(data);
        return app.createWorkbook(data);
      };
      const { id } = await create(userId);
      const input = { id, name: "Updated design", expectedRevision: "1" };
      const first = await web(name, input).expect(200);
      const saved = z
        .object({ revision: z.literal("2"), updatedAt: z.iso.datetime() })
        .passthrough()
        .parse(first.body);
      app.afterEach();
      const second = await call(name, {
        ...input,
        expectedRevision: saved.revision,
      });
      const read = await app
        .get(app.resolveOrpcPath(operations[name], { id }))
        .withAuth(userId, connection.email)
        .expect(200);
      const current = z
        .object({ revision: z.literal("3"), updatedAt: z.iso.datetime() })
        .parse(read.body);
      expect(second.structuredContent).toEqual({
        result: { ...saved, ...current },
      });
      await refused(name, input, 409);
      const other = await create(await app.createTestUser());
      await refused(name, { ...input, id: other.id }, 403);
      const writes = await receipts();
      expect(writes).toHaveLength(3);
      expect(writes).toContainEqual(
        expect.objectContaining({
          operation: name,
          outcome: "succeeded",
        }),
      );
      expect(writes.filter((row) => row.outcome === "failed")).toHaveLength(2);
      expect(JSON.stringify(writes)).not.toContain(input.name);
      for (const row of writes) z.uuid().parse(row.requestId);
    },
  );

  it("publishes the same version as the web API and does not redispatch a duplicate key", async () => {
    const name = "workbooks.publishWorkbookVersion";
    const { id } = await app.createWorkbook({
      name: "Private draft",
      createdBy: userId,
      metadata: { scale: 5 },
      visibility: "private",
    });
    const input = { id, expectedRevision: "1" };
    const key = crypto.randomUUID();
    const published = await call(name, input, key);
    const first = await web(name, input).expect(200);
    expect(published.structuredContent).toEqual({
      result: first.body as unknown,
    });
    app.afterEach();
    expect((await call(name, input, key)).isError).toBe(true);
    expect(await app.database.select().from(workbookVersions)).toHaveLength(1);
    expect(await receipts()).toHaveLength(1);
    await refused(name, { ...input, expectedRevision: "2" }, 409);
    const other = await app.createWorkbook({
      name: "Other",
      createdBy: await app.createTestUser(),
      visibility: "private",
    });
    await refused(name, { ...input, id: other.id }, 403);
  });

  it("moves the same experiment pin as the web API and refuses stale and unauthorized pins", async () => {
    const name = "experiments.setWorkbookVersion";
    const { experiment } = await app.createExperiment({
      name: "Light",
      userId,
    });
    const workbook = await app.createWorkbook({
      name: "Draft",
      createdBy: userId,
    });
    const attached = await app.module
      .get(AttachWorkbookUseCase)
      .execute(experiment.id, workbook.id, userId);
    assertSuccess(attached);
    const second = await app.createWorkbookVersion({
      workbookId: workbook.id,
      version: 2,
      cells: [],
      createdBy: userId,
    });
    const input = {
      id: experiment.id,
      expectedVersionId: attached.value.workbookVersionId,
      versionId: second.id,
    };
    const moved = await web(name, input).expect(200);
    await web(name, {
      id: experiment.id,
      expectedVersionId: second.id,
      versionId: input.expectedVersionId,
    }).expect(200);
    app.afterEach();
    expect((await call(name, input)).structuredContent).toEqual({
      result: moved.body as unknown,
    });
    await refused(name, input, 409);
    const { experiment: other } = await app.createExperiment({
      name: "Other",
      userId: await app.createTestUser(),
    });
    await refused(name, { ...input, id: other.id }, 403);
  });

  it("identifies the missing source and cell through both tools without publishing", async () => {
    const protocolId = crypto.randomUUID();
    const { id } = await app.createWorkbook({
      name: "Missing source",
      createdBy: userId,
      cells: [
        { id: "ref", type: "protocol", payload: { protocolId, version: 1 }, isCollapsed: false },
      ],
    });
    await checkRefusal(
      "workbooks.publishWorkbookVersion",
      { id, expectedRevision: "1" },
      "missing_workbook_source",
      "Missing protocol " + protocolId + " in cell 1",
    );
    expect(await app.database.select().from(workbookVersions)).toHaveLength(0);
  });

  async function checkRefusal(
    name: string,
    input: Record<string, unknown>,
    code: "stale_source" | "CONFLICT" | "BAD_REQUEST" | "missing_workbook_source",
    guidance?: string,
  ) {
    app.afterEach();
    const keyed = {
      name: "call_operation",
      arguments: { name, input, idempotencyKey: crypto.randomUUID() },
    };
    for (const request of [{ name: operationToolName(name), arguments: input }, keyed]) {
      const result = await connection.client.callTool(request);
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain(code);
      if (guidance) expect(JSON.stringify(result.content)).toContain(guidance);
      expect(JSON.stringify(result.content)).not.toContain("outcome unknown");
    }
    const replay = await connection.client.callTool(keyed);
    expect(replay.isError).toBe(true);
    expect(JSON.stringify(replay.content)).toContain("idempotency_conflict");
    expect(await receipts()).toMatchObject([{ outcome: "failed" }, { outcome: "failed" }]);
  }

  it.each([
    "experiments.updateExperiment",
    "experiments.updateExperimentDashboard",
    "macros.updateMacro",
    "protocols.updateProtocol",
    "workbooks.updateWorkbook",
  ] as const)("rejects a revision without changes on %s", async (operation) => {
    const row = { name: "Original", createdBy: userId };
    const create = async (): Promise<{ id: string; dashboardId?: string }> => {
      if (operation === "macros.updateMacro") return app.createMacro(row);
      if (operation === "protocols.updateProtocol") return app.createProtocol(row);
      if (operation === "workbooks.updateWorkbook") return app.createWorkbook(row);
      const { id } = (await app.createExperiment({ ...row, userId })).experiment;
      if (operation === "experiments.updateExperiment") return { id };
      const [dashboard] = await app.database
        .insert(experimentDashboards)
        .values({ ...row, experimentId: id })
        .returning();
      return { id, dashboardId: dashboard.id };
    };
    const { id, dashboardId } = await create();
    const input = { id, ...(dashboardId && { dashboardId }), expectedRevision: "1" };
    const response = await web(operation, input).expect(400);
    expect(response.body).toMatchObject({
      defined: true,
      code: "BAD_REQUEST",
      data: {
        issues: [{ message: "Provide at least one editable field besides expectedRevision." }],
      },
    });
    await checkRefusal(operation, input, "BAD_REQUEST", "editable field");
    const current = await app
      .get(app.resolveOrpcPath(operations[operation], { id, dashboardId: dashboardId ?? "" }))
      .withAuth(userId, connection.email)
      .expect(200);
    expect(current.body).toMatchObject({ name: row.name, revision: "1" });
  });

  it.each([
    ["archived", { status: "archived" }, { name: "Renamed" }],
    ["public", { visibility: "public" }, { embargoUntil: "2020-01-01T00:00:00.000Z" }],
  ] as const)("records a stale edit of an %s experiment as a refusal", async (_, state, change) => {
    const { experiment } = await app.createExperiment({ name: "Original", userId, ...state });
    await app.database
      .update(experiments)
      .set({ description: "Newer" })
      .where(eq(experiments.id, experiment.id));
    const input = { id: experiment.id, ...change, expectedRevision: "1" };
    await web("experiments.updateExperiment", input).expect(409);
    await checkRefusal("experiments.updateExperiment", input, "stale_source");
  });

  it.each([
    ["macros.createMacro", { language: "python", code: "MQ==" }],
    ["protocols.createProtocol", { family: "generic", code: [{}] }],
    ["experiments.createExperiment", { visibility: "private" }],
  ] as const)("records a duplicate name as a refusal on %s", async (operation, fields) => {
    const name = "Taken";
    const row = { name, createdBy: userId };
    if (operation === "macros.createMacro") await app.createMacro(row);
    else if (operation === "protocols.createProtocol") await app.createProtocol(row);
    else await app.createExperiment({ name, userId });
    const input = { name, ...fields };
    const prechecked = operation === "experiments.createExperiment";
    const code = prechecked ? "BAD_REQUEST" : "CONFLICT";
    const path = app.resolveOrpcPath(creates[operation]);
    const response = await app
      .post(path)
      .withAuth(userId, connection.email)
      .send(input)
      .expect(prechecked ? 400 : 409);
    expect(response.body).toMatchObject({
      defined: true,
      code,
      data: { code: prechecked ? "EXPERIMENT_NAME_TAKEN" : "REPOSITORY_DUPLICATE" },
    });
    await checkRefusal(operation, input, code, "different name");
  });

  it.each([
    "macros.updateMacro",
    "protocols.updateProtocol",
    "experiments.updateExperiment",
  ] as const)("refuses a rename to a taken name on %s", async (operation) => {
    const create = async (name: string) => {
      const row = { name, createdBy: userId };
      if (operation === "macros.updateMacro") return app.createMacro(row);
      if (operation === "protocols.updateProtocol") return app.createProtocol(row);
      return (await app.createExperiment({ name, userId })).experiment;
    };
    const { id } = await create("Original");
    const { name } = await create("Taken");
    const response = await web(operation, { id, name }).expect(409);
    expect(response.body).toMatchObject({
      defined: true,
      code: "CONFLICT",
      data: { code: "REPOSITORY_DUPLICATE" },
    });
    await checkRefusal(operation, { id, name }, "CONFLICT", "different name");
    const current = await app
      .get(app.resolveOrpcPath(operations[operation], { id }))
      .withAuth(userId, connection.email)
      .expect(200);
    expect(current.body).toMatchObject({ name: "Original" });
  });

  it.each(["attachWorkbook", "detachWorkbook", "upgradeWorkbookVersion"] as const)(
    "reports a concurrent experiment pin change on %s",
    async (operation) => {
      const {
        experiment: { id },
      } = await app.createExperiment({ name: "Trial", userId });
      const { id: workbookId } = await app.createWorkbook({ name: "Draft", createdBy: userId });
      const attached = await app.module.get(AttachWorkbookUseCase).execute(id, workbookId, userId);
      assertSuccess(attached);
      const first = attached.value.workbookVersionId;
      const second = await app.createWorkbookVersion({
        workbookId,
        version: 2,
        cells: [],
        createdBy: userId,
      });
      const repo = app.module.get(ExperimentRepository);
      const change = repo.changeWorkbook.bind(repo) as ExperimentRepository["changeWorkbook"];
      // Move the pin after the use case reads it, before the real conditional update.
      const writes = vi.spyOn(repo, "changeWorkbook").mockImplementation(async (...args) => {
        const workbookVersionId = args[1].workbookVersionId === first ? second.id : first;
        await app.database
          .update(experiments)
          .set({ workbookVersionId })
          .where(eq(experiments.id, id));
        return change(...args);
      });
      const path = app.resolveOrpcPath(contract.experiments[operation], { id });
      const body: Record<string, string> = operation === "attachWorkbook" ? { workbookId } : {};
      const web = await app.post(path).withAuth(userId, connection.email).send(body).expect(409);
      expect(web.body).toMatchObject({ defined: true, code: "stale_source", status: 409 });
      await checkRefusal("experiments." + operation, { id, ...body }, "stale_source");
      expect(writes).toHaveBeenCalledTimes(3);
      const saved = await repo.findOne(id);
      assertSuccess(saved);
      expect(saved.value).toMatchObject({ workbookId, workbookVersionId: second.id });
    },
  );

  it.each(["cancelJoinRequest", "rejectJoinRequest", "approveJoinRequest"] as const)(
    "reports a lost experiment join decision on %s",
    async (operation) => {
      const other = await app.createTestUser();
      const cancel = operation === "cancelJoinRequest";
      const owner = cancel ? other : userId;
      const requester = cancel ? userId : other;
      const {
        experiment: { id },
      } = await app.createExperiment({ name: "Trial", userId: owner });
      const requests = app.module.get(ExperimentJoinRequestRepository);
      const pending = await requests.create(id, requester, undefined);
      assertSuccess(pending);
      const input = { id, requestId: pending.value.id };
      const find = requests.findById.bind(requests) as ExperimentJoinRequestRepository["findById"];
      // A competing decision wins between the read and the claim. Subsequent attempts see it.
      vi.spyOn(requests, "findById").mockImplementationOnce(async (requestId) => {
        const prior = await find(requestId);
        assertSuccess(
          await requests.markDecided(requestId, cancel ? "rejected" : "cancelled", other),
        );
        return prior;
      });
      const path = app.resolveOrpcPath(contract.experiments[operation], input);
      const web = await (cancel ? app.delete(path) : app.post(path))
        .withAuth(userId, connection.email)
        .expect(409);
      expect(web.body).toMatchObject({ defined: true, code: "CONFLICT", status: 409 });
      await checkRefusal("experiments." + operation, input, "CONFLICT");
      const saved = await find(input.requestId);
      assertSuccess(saved);
      expect(saved.value?.status).toBe(cancel ? "rejected" : "cancelled");
    },
  );
});
