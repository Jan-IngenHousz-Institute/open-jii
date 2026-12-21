import { randomUUID } from "node:crypto";

import { MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import {
  agentCreateRequests,
  agentWrites,
  eq,
  oauthClients,
  oauthConsents,
  sql,
  workbooks,
} from "@repo/database";
import { API_READ, API_WRITE, API_POLICY } from "@repo/mcp/tool-registry";

import { ApiGrantService } from "../../common/modules/mcp/services/auth/api-grant";
import { OperationCatalogue } from "../../common/modules/mcp/services/catalogue/operation-catalogue";
import { MCP_AGENT_WRITES } from "../../common/modules/mcp/services/dispatch/agent-write.port";
import { digest } from "../../common/modules/mcp/services/dispatch/digest";
import { TestHarness } from "../../test/test-harness";
import { AgentWriteRetentionService } from "../application/services/agent-write-retention";
import { BeginAgentWriteUseCase } from "../application/use-cases/begin-agent-write/begin-agent-write";
import { FinishAgentWriteUseCase } from "../application/use-cases/finish-agent-write/finish-agent-write";
import { AgentWriteRepository } from "../core/repositories/agent-write.repository";
import { AgentWriteAdapter } from "./agent-write.adapter";

const app = TestHarness.App;
let store: AgentWriteAdapter;
let userId: string;
let workbookId: string;
beforeAll(async () => {
  await app.setup({ useProductionBodyParser: true });
  store = app.module.get(AgentWriteAdapter);
  expect(app.module.get(MCP_AGENT_WRITES)).toBe(store);
});
beforeEach(async () => {
  await app.beforeEach();
  userId = await app.createTestUser();
  workbookId = (
    await app.createWorkbook({ createdBy: userId, name: "Light", visibility: "public" })
  ).id;
});
afterEach(() => app.afterEach());
afterAll(async () => app.teardown());

async function write(actor = userId, writePolicyVersion = API_POLICY) {
  const grantId = randomUUID();
  const clientId = randomUUID();
  await app.database.insert(oauthClients).values({ clientId, name: "Assistant", redirectUris: [] });
  await app.database.insert(oauthConsents).values({
    id: grantId,
    userId: actor,
    clientId,
    writePolicyVersion,
    resources: [mcpResource],
    scopes: [MCP_SCOPES.read, MCP_SCOPES.write, API_READ, API_WRITE],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return {
    userId: actor,
    clientId,
    grantId,
    grantVersion: 1,
    writePolicyVersion,
    clientName: "Assistant",
    operation: "workbooks.createWorkbook",
    idempotencyKey: randomUUID(),
    requestId: "test-request",
    requestHash: digest({ name: "Light", visibility: "public" }),
  };
}

it("reserves one pending write, withholds a finished result and rejects changed input", async () => {
  const request = await write();
  const attempts = await Promise.allSettled([store.begin(request), store.begin(request)]);
  expect(attempts.filter((r) => r.status === "rejected")).toMatchObject([
    { reason: { code: "idempotency_conflict" } },
  ]);
  const list = () => app.module.get(AgentWriteRepository).listForClient(userId, request.clientId);
  const {
    items: [pending],
    totalCount,
  } = await list();
  expect(totalCount).toBe(1);
  expect(pending).toMatchObject({
    outcome: "pending",
    clientName: request.clientName,
    requestId: request.requestId,
  });
  const result = {
    outcome: "succeeded" as const,
  };
  await store.finish(pending.id, result);
  await store.finish(pending.id, result);
  await expect(
    store.begin({
      ...request,
      requestId: "retry",
      requestHash: digest({ visibility: "public", name: "Light" }),
    }),
  ).rejects.toMatchObject({ code: "idempotency_conflict" });
  await expect(store.begin({ ...request, requestHash: digest({}) })).rejects.toMatchObject({
    code: "idempotency_conflict",
  });
  await expect(store.finish(pending.id, { outcome: "failed" })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect((await list()).items).toEqual([
    {
      ...pending,
      outcome: "succeeded",
    },
  ]);
  const [reservation] = await app.database.select().from(agentCreateRequests);
  expect(reservation).toEqual({
    userId,
    clientId: request.clientId,
    operation: request.operation,
    idempotencyKey: request.idempotencyKey,
    writeId: pending.id,
    requestHash: digest([
      request.requestHash,
      request.grantId,
      request.grantVersion,
      request.writePolicyVersion,
    ]),
  });
  const [activity] = await app.database.select().from(agentWrites);
  expect(activity).toEqual({
    ...pending,
    outcome: "succeeded",
    createdAt: new Date(pending.createdAt),
  });
  expect(
    (await app.module.get(AgentWriteRepository).listForClient(userId, randomUUID())).totalCount,
  ).toBe(0);
  expect(
    (
      await app.module
        .get(AgentWriteRepository)
        .listForClient(await app.createTestUser(), request.clientId)
    ).totalCount,
  ).toBe(0);
  await app.database.delete(workbooks).where(eq(workbooks.id, workbookId));
  await expect(store.begin(request)).rejects.toMatchObject({ code: "idempotency_conflict" });
});

it.each(["failed", "partial"] as const)(
  "retains dispatched keys for a %s outcome",
  async (outcome) => {
    const request = await write();
    const first = await store.begin(request);
    await store.finish(first.writeId, { outcome });
    const page = await app.module.get(AgentWriteRepository).listForClient(userId, request.clientId);
    expect(page.items[0]).toMatchObject({ outcome });
    await expect(store.begin(request)).rejects.toMatchObject({
      code: "idempotency_conflict",
      message: expect.stringContaining(outcome) as unknown,
    });
  },
);

it("keeps a committed create pending when its receipt is lost, even after a restart", async () => {
  const request = await write();
  const first = await store.begin(request);
  await app.createWorkbook({
    createdBy: userId,
    name: "Light",
    visibility: "public",
  });
  // The route committed, then the process stopped before finish. An empty receipt proves nothing.
  const repository = new AgentWriteRepository(app.database, app.module.get(ApiGrantService));
  const recovered = new AgentWriteAdapter(
    new BeginAgentWriteUseCase(repository, app.module.get(OperationCatalogue)),
    new FinishAgentWriteUseCase(repository),
  );
  await expect(recovered.begin({ ...request, requestId: "retry" })).rejects.toMatchObject({
    code: "idempotency_conflict",
    message: "The original request's outcome is unknown. Check the target before retrying.",
  });
  const page = await repository.listForClient(userId, request.clientId);
  expect(page.totalCount).toBe(1);
  expect(page.items[0]).toMatchObject({ id: first.writeId, outcome: "pending" });
  // A known receipt may arrive later. Recover it without dispatching the create again.
  await recovered.finish(first.writeId, {
    outcome: "succeeded",
  });
  await expect(recovered.begin(request)).rejects.toMatchObject({ code: "idempotency_conflict" });
});

it("rejects a repeated create without returning the original reply", async () => {
  const request = await write();
  const started = await store.begin(request);
  await store.finish(started.writeId, {
    outcome: "succeeded",
  });
  await expect(store.begin(request)).rejects.toMatchObject({ code: "idempotency_conflict" });
  expect(
    (await app.module.get(AgentWriteRepository).listForClient(userId, request.clientId)).totalCount,
  ).toBe(1);
});

it.each([
  "iot.issueIotCredentials",
  "workbooks.getWorkbook",
  "unknown.create",
  "agentWrites.listAgentWrites",
])("declines an unpublished mutation or read %s before recording activity", async (operation) => {
  const request = await write();
  await expect(store.begin({ ...request, operation })).rejects.toMatchObject({
    code: "access_lost",
  });
  expect(
    (await app.module.get(AgentWriteRepository).listForClient(userId, request.clientId)).totalCount,
  ).toBe(0);
});

it("checks the live consent again on replay and keeps history after disconnection", async () => {
  const request = await write();
  const original = await store.begin(request);
  await store.finish(original.writeId, {
    outcome: "succeeded",
  });
  await app.database
    .update(oauthConsents)
    .set({ writeGrantVersion: 2 })
    .where(eq(oauthConsents.id, request.grantId));
  await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
  await expect(store.begin({ ...request, grantVersion: 2 })).rejects.toMatchObject({
    code: "idempotency_conflict",
  });
  await app.database.delete(oauthConsents).where(eq(oauthConsents.id, request.grantId));
  await expect(store.begin({ ...request, grantVersion: 2 })).rejects.toMatchObject({
    code: "access_lost",
  });
  const history = await app.module
    .get(AgentWriteRepository)
    .listForClient(userId, request.clientId);
  expect(history.items).toMatchObject([{ operation: request.operation }]);
});

it.each([
  { scopes: [MCP_SCOPES.read] },
  { scopes: [MCP_SCOPES.write] },
  { resources: [] },
  { writePolicyVersion: 99 },
])("checks the committed consent after a concurrent change %o", async (change) => {
  const request = await write();
  const attempt = await app.database.transaction(async (tx) => {
    await tx.update(oauthConsents).set(change).where(eq(oauthConsents.id, request.grantId));
    const pending = store.begin(request).then(
      () => "started",
      (error: unknown) => error,
    );
    return { pending };
  });
  await expect(attempt.pending).resolves.toMatchObject({ code: "access_lost" });
  expect(
    (await app.module.get(AgentWriteRepository).listForClient(userId, request.clientId)).totalCount,
  ).toBe(0);
});

it("requires the same app, grant, account and enabled client", async () => {
  const request = await write();
  for (const delta of [
    { clientId: randomUUID() },
    { userId: randomUUID() },
    { grantId: randomUUID() },
    { writePolicyVersion: 0 },
  ])
    await expect(store.begin({ ...request, ...delta })).rejects.toMatchObject({
      code: "access_lost",
    });
  await app.database
    .update(oauthClients)
    .set({ disabled: true })
    .where(eq(oauthClients.clientId, request.clientId));
  await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
  expect(
    (await app.module.get(AgentWriteRepository).listForClient(userId, request.clientId)).totalCount,
  ).toBe(0);
});

it("cancels a waiting reservation before it can create an activity row", async () => {
  const request = await write();
  const key = JSON.stringify([userId, request.clientId, request.operation, request.idempotencyKey]);
  const attempt = await app.database.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    const result = store.begin(request, AbortSignal.timeout(50)).then(
      () => "started",
      () => "cancelled",
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    return { result };
  });
  expect(await attempt.result).toBe("cancelled");
  expect(await app.database.select().from(agentWrites)).toEqual([]);
});

it("expires a key with its activity even between hourly purges", async () => {
  const request = await write();
  const original = await store.begin(request);
  await store.finish(original.writeId, {
    outcome: "succeeded",
  });
  await app.database.update(agentWrites).set({ createdAt: sql`now() - interval '89 days'` });
  await expect(store.begin(request)).rejects.toMatchObject({ code: "idempotency_conflict" });
  await app.database.update(agentWrites).set({ createdAt: sql`now() - interval '90 days'` });
  expect((await store.begin(request)).writeId).toBeTruthy();
  expect(await app.database.select().from(agentWrites)).toHaveLength(1);
  expect(await app.database.select().from(agentCreateRequests)).toHaveLength(1);
});

it("allows retry after a pre-dispatch failure and expires activity with its replay records", async () => {
  const request = await write();
  const first = await store.begin(request);
  await store.finish(first.writeId, { outcome: "failed", notSent: true });
  await expect(store.finish(first.writeId, { outcome: "succeeded" })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  expect((await store.begin(request)).writeId).toBeTruthy();
  const page = await app.module
    .get(AgentWriteRepository)
    .listForClient(userId, request.clientId, { pageSize: 1, page: 2 });
  expect(page).toMatchObject({ totalCount: 2, totalPages: 2, items: [{ outcome: "failed" }] });
  await app.database.update(agentWrites).set({ createdAt: sql`now() - interval '91 days'` });
  expect(
    (await app.module.get(AgentWriteRepository).listForClient(userId, request.clientId)).items,
  ).toEqual([]);
  await app.module.get(AgentWriteRetentionService).purge();
  expect(await app.database.select().from(agentWrites)).toHaveLength(0);
  expect(await app.database.select().from(agentCreateRequests)).toHaveLength(0);
});
