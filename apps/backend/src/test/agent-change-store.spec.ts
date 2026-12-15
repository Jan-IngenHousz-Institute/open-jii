import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";

import { contract } from "@repo/api/contract";
import { zRunResult } from "@repo/api/domains/agent-change/run-result.schema";
import { agentChangeFixture } from "@repo/api/fixtures/agent-change";
import {
  agentCreateRequests,
  agentRunKeys,
  agentRunResults,
  agentWrites,
  eq,
  experiments,
  organizationMembers,
  resourceGrants,
  sql,
  users,
  workbooks,
} from "@repo/database";

import { AgentChangeStore } from "../agent-changes/agent-change-store.service";
import { digest } from "../agent-changes/digest";
import { boundReport } from "../agent-changes/run-report";
import { AuthorizationService } from "../authorization/authorization.service";
import { MCP_CHANGE_STORE } from "../mcp/operation-tools";
import { TestHarness } from "./test-harness";

const app = TestHarness.App;
let store: AgentChangeStore;
let userId: string;
let workbookId: string;
beforeAll(async () => {
  await app.setup({ useProductionBodyParser: true });
  store = app.module.get(AgentChangeStore);
  expect(app.module.get(MCP_CHANGE_STORE)).toBe(store);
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

function write() {
  return {
    userId,
    clientId: randomUUID(),
    clientName: "Assistant",
    operation: "workbooks.createWorkbook",
    replayAction: "read" as const,
    targetKind: "workbook" as const,
    idempotencyKey: randomUUID(),
    requestId: "test-request",
    requestHash: digest({ name: "Light", visibility: "public" }),
  };
}

it("reserves one pending write, replays a finished result and rejects changed input", async () => {
  const request = write();
  const attempts = await Promise.allSettled([store.begin(request), store.begin(request)]);
  expect(attempts.filter((r) => r.status === "rejected")).toMatchObject([
    { reason: { code: "idempotency_conflict" } },
  ]);
  const list = () => store.listForClient(userId, request.clientId);
  const {
    items: [pending],
    totalCount,
  } = await list();
  expect(totalCount).toBe(1);
  expect(pending).toMatchObject({
    outcome: "pending",
    targetId: null,
    afterRevision: null,
    clientName: request.clientName,
    requestId: request.requestId,
  });
  const response = {
    id: workbookId,
    name: "Light",
    revision: "1",
    cells: [{ id: "note", type: "markdown", content: "private workbook content" }],
    metadata: { experiment: "private label" },
  };
  const result = {
    outcome: "succeeded" as const,
    targetId: workbookId,
    targetName: response.name,
    afterRevision: "1",
    response,
  };
  await store.finish(pending.id, result);
  await store.finish(pending.id, result);
  await expect(store.finish(pending.id, { ...result, afterRevision: "2" })).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    store.begin({
      ...request,
      requestId: "retry",
      requestHash: digest({ visibility: "public", name: "Light" }),
    }),
  ).resolves.toEqual({ replayed: true, response });
  await expect(store.begin({ ...request, requestHash: digest({}) })).rejects.toMatchObject({
    code: "idempotency_conflict",
  });
  await expect(store.finish(pending.id, { outcome: "failed" })).rejects.toMatchObject({
    status: 409,
  });
  expect((await list()).items).toEqual([
    {
      ...pending,
      outcome: "succeeded",
      targetId: workbookId,
      afterRevision: "1",
    },
  ]);
  const activity = await app.database.select().from(agentWrites);
  expect(activity[0]).not.toHaveProperty("targetName");
  expect(JSON.stringify(activity)).not.toContain("private workbook content");
  expect(JSON.stringify(activity)).not.toContain("private label");
  expect((await store.listForClient(userId, randomUUID())).totalCount).toBe(0);
  expect((await store.listForClient(await app.createTestUser(), request.clientId)).totalCount).toBe(
    0,
  );
  await app.database.delete(workbooks).where(eq(workbooks.id, workbookId));
  await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
});

it("keeps a successful reservation when the answer was too large to keep", async () => {
  const request = write();
  const started = await store.begin(request);
  if (started.replayed) throw new Error("Unexpected replay");
  await store.finish(started.writeId, {
    outcome: "succeeded",
    targetId: workbookId,
    afterRevision: "1",
    response: null,
  });
  expect(await store.begin(request)).toEqual({ replayed: true, response: null });
  expect((await store.listForClient(userId, request.clientId)).totalCount).toBe(1);
});

it("will not replay a publication after an editor becomes a viewer", async () => {
  const editor = await app.createTestUser();
  const grant = await app.addResourceGrant({
    resourceType: "workbook",
    resourceId: workbookId,
    granteeType: "user",
    granteeId: editor,
    role: "admin",
  });
  const request = {
    ...write(),
    userId: editor,
    operation: "workbooks.publishWorkbookVersion",
    replayAction: "update" as const,
    targetId: workbookId,
  };
  const started = await store.begin(request);
  if (started.replayed) throw new Error("Unexpected replay");
  const response = { workbookId, version: 1 };
  await store.finish(started.writeId, {
    outcome: "succeeded",
    targetId: workbookId,
    afterRevision: "1",
    response,
  });
  expect(await store.begin(request)).toEqual({ replayed: true, response });
  await app.database
    .update(resourceGrants)
    .set({ role: "viewer" })
    .where(eq(resourceGrants.id, grant.id));
  await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
});

it("denies replay when the operation does not declare a permission", async () => {
  const request = { ...write(), replayAction: undefined };
  const started = await store.begin(request);
  if (started.replayed) throw new Error("Unexpected replay");
  await store.finish(started.writeId, {
    outcome: "succeeded",
    targetId: workbookId,
    afterRevision: "1",
    response: { id: workbookId },
  });
  await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
});

it.each(["experiments.createJoinCode", "sharing.createGrant", "users.createInvitation"])(
  "withholds a stored %s result from a former administrator who can still read",
  async (operation) => {
    const { experiment } = await app.createExperiment({
      userId: await app.createTestUser(),
      name: "Light",
      visibility: "public",
    });
    const targetId = experiment.id;
    await app.addExperimentAdmin(targetId, userId);
    const replayAction =
      operation === "users.createInvitation" ? ("manage" as const) : ("share" as const);
    const request = {
      ...write(),
      operation,
      replayAction,
      targetKind: "experiment" as const,
      targetId,
    };
    const started = await store.begin(request);
    if (started.replayed) throw new Error("Unexpected replay");
    const response = { id: targetId, name: "Light" };
    await store.finish(started.writeId, {
      outcome: "succeeded",
      targetId,
      afterRevision: null,
      response,
    });
    expect(await store.begin(request)).toEqual({ replayed: true, response });
    if (operation === "users.createInvitation") {
      await app.database
        .update(experiments)
        .set({ status: "archived" })
        .where(eq(experiments.id, targetId));
      await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
      await app.database
        .update(experiments)
        .set({ status: "active" })
        .where(eq(experiments.id, targetId));
    }
    await app.database.delete(resourceGrants).where(eq(resourceGrants.granteeId, userId));
    await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
  },
);

it("logs unversioned writes but denies replay without a resource access check", async () => {
  const request = { ...write(), operation: "teams.createTeam", targetKind: "team" as const };
  const started = await store.begin(request);
  if (started.replayed) throw new Error("Unexpected replay");
  const targetId = randomUUID();
  await store.finish(started.writeId, {
    outcome: "succeeded",
    targetId,
    afterRevision: null,
    response: { id: targetId, name: "Light" },
  });
  const page = await store.listForClient(userId, request.clientId);
  expect(page.items).toMatchObject([
    { targetKind: "team", targetId, beforeRevision: null, afterRevision: null },
  ]);
  await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
});

it("records an unknown target without returning the answer on a retry", async () => {
  const request = write();
  const started = await store.begin(request);
  if (started.replayed) throw new Error("Unexpected replay");
  await store.finish(started.writeId, {
    outcome: "succeeded",
    targetId: null,
    afterRevision: null,
    response: null,
  });
  const page = await store.listForClient(userId, request.clientId);
  expect(page.items).toMatchObject([{ outcome: "succeeded", targetId: null }]);
  await expect(store.begin(request)).rejects.toMatchObject({ code: "access_lost" });
});

it("cancels a waiting reservation before it can create an activity row", async () => {
  const request = write();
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
  const request = write();
  const original = await store.begin(request);
  if (original.replayed) throw new Error("Unexpected replay");
  await store.finish(original.writeId, {
    outcome: "succeeded",
    targetId: workbookId,
    afterRevision: "1",
    response: { id: workbookId },
  });
  await app.database.update(agentWrites).set({ createdAt: sql`now() - interval '89 days'` });
  expect((await store.begin(request)).replayed).toBe(true);
  await app.database.update(agentWrites).set({ createdAt: sql`now() - interval '90 days'` });
  expect((await store.begin(request)).replayed).toBe(false);
  expect(await app.database.select().from(agentWrites)).toHaveLength(1);
  expect(await app.database.select().from(agentCreateRequests)).toHaveLength(1);
});

it("allows retry after a confirmed failure and expires activity with its replay records", async () => {
  const request = write();
  const first = await store.begin(request);
  if (first.replayed) throw new Error("Unexpected replay");
  await store.finish(first.writeId, { outcome: "failed" });
  expect((await store.begin(request)).replayed).toBe(false);
  const page = await store.listForClient(userId, request.clientId, { pageSize: 1, page: 2 });
  expect(page).toMatchObject({ totalCount: 2, totalPages: 2, items: [{ outcome: "failed" }] });
  await app.database.update(agentWrites).set({ createdAt: sql`now() - interval '91 days'` });
  expect((await store.listForClient(userId, request.clientId)).items).toEqual([]);
  await store.purge();
  expect(await app.database.select().from(agentWrites)).toHaveLength(0);
  expect(await app.database.select().from(agentCreateRequests)).toHaveLength(0);
});

function report() {
  return {
    ...agentChangeFixture(userId).success,
    workbookId,
    startedAt: new Date(Date.now() - 10000).toISOString(),
    finishedAt: new Date().toISOString(),
  };
}

it("requires a live cookie for uploads and stores the result apart from the draft", async () => {
  const { workbookId: id, ...body } = report();
  const path = app.resolveOrpcPath(contract.agentChanges.recordRunResult, { workbookId: id });
  const origin = app.module.get(ConfigService).getOrThrow<string[]>("cors.options.origin")[0];
  const send = () =>
    app.post(path).withAuth(userId).set("Origin", origin).set("Cookie", "test=fixture");
  await send().send(body).expect(403);
  await send().unset("Authorization").set("x-api-key", "fixture").send(body).expect(403);
  await send().unset("Authorization").unset("Origin").send(body).expect(403);
  const response = await send().unset("Authorization").send(body).expect(200);
  expect(zRunResult.parse(response.body)).toMatchObject({ ranBy: userId, report: body });
  expect(app.sessionLookup).toHaveBeenCalledWith({
    headers: expect.any(Headers) as unknown,
    query: { disableCookieCache: true, disableRefresh: true },
  });
  expect(await app.database.select().from(workbooks)).toMatchObject([{ revision: "1", cells: [] }]);
  expect(await app.database.select().from(agentRunKeys)).toHaveLength(1);
  await app.database.delete(workbooks).where(eq(workbooks.id, id));
  expect(await app.database.select().from(agentRunKeys)).toEqual([]);
  expect(await app.database.select().from(agentRunResults)).toEqual([]);
});

it("deduplicates on the original input, fences by runner and membership, and purges after seven days", async () => {
  const input = report();
  input.steps[0].output = "é".repeat(2048);
  const upload = () => store.recordRunResult(userId, input);
  const [first, again] = await Promise.all([upload(), upload()]);
  expect(first).toEqual(again);
  expect(first.report.steps[0]).toMatchObject({ outputTruncated: true });
  expect(first.report.steps[0]).not.toHaveProperty("output");
  expect(Date.parse(first.expiresAt) - Date.parse(first.recordedAt)).toBe(7 * 86400000);
  expect(await store.getRunResult(userId, { workbookId })).toEqual(first);
  const other = await app.createTestUser();
  await expect(store.getRunResult(other, input)).rejects.toMatchObject({ code: "access_lost" });
  await app.database
    .insert(organizationMembers)
    .values({ organizationId: first.organizationId, userId: other, role: "member" });
  await expect(store.getRunResult(other, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect((await store.recordRunResult(other, input)).ranBy).toBe(other);
  input.steps[0].output = "é".repeat(2049);
  await expect(upload()).rejects.toMatchObject({ code: "idempotency_conflict" });
  await app.database.delete(organizationMembers).where(eq(organizationMembers.userId, other));
  await expect(store.getRunResult(other, input)).rejects.toMatchObject({ code: "access_lost" });
  await app.database.update(agentRunResults).set({ expiresAt: sql`now()` });
  await expect(store.getRunResult(userId, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await store.purge();
  expect(await app.database.select().from(agentRunResults)).toEqual([]);
  const old = new Date(Date.now() - 8 * 86400000).toISOString();
  await expect(
    store.recordRunResult(userId, {
      ...input,
      runId: randomUUID(),
      startedAt: old,
      finishedAt: old,
    }),
  ).rejects.toMatchObject({ status: 400 });
});

it.each([false, true])(
  "treats a run as expired even when the runner clock was ahead (purge=%s)",
  async (purged) => {
    const input = { ...report(), finishedAt: new Date(Date.now() + 60_000).toISOString() };
    await store.recordRunResult(userId, input);
    await app.database
      .update(agentRunResults)
      .set({ recordedAt: sql`now() - interval '168 hours'`, expiresAt: sql`now()` });
    if (purged) await store.purge();
    await expect(store.recordRunResult(userId, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(store.getRunResult(userId, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
  },
);

it("refuses a run that claims to finish far in the future", async () => {
  const input = { ...report(), finishedAt: new Date(Date.now() + 600_000).toISOString() };
  await expect(store.recordRunResult(userId, input)).rejects.toMatchObject({ status: 400 });
  expect(await app.database.select().from(agentRunResults)).toEqual([]);
});

it("keeps the failure and recent branch decisions under both budgets", () => {
  const { success, failure } = agentChangeFixture(userId);
  const failed = failure.steps[2];
  if (failed.kind !== "macro" || !failed.error) throw new Error("Expected failed macro");
  failed.error.message = "x".repeat(270000);
  failed.error.availableInputKeys = ["light", "x".repeat(5000)];
  failure.steps = [
    ...Array.from({ length: 300 }, () => success.steps[1]),
    success.steps[3],
    failed,
  ];
  const bounded = boundReport(failure);
  expect(bounded.stepsTruncated).toBe(true);
  expect(bounded.steps).toHaveLength(256);
  expect(Buffer.byteLength(JSON.stringify(bounded))).toBeLessThanOrEqual(256 * 1024);
  expect(bounded.steps.slice(-2)).toMatchObject([
    { kind: "branch" },
    {
      kind: "macro",
      macro: failed.macro,
      error: {
        missingKey: "light_value",
        availableInputKeys: ["light"],
        message: expect.stringContaining("[truncated]") as unknown,
      },
    },
  ]);
  failure.steps.push(success.steps[0]);
  expect(() => boundReport(failure)).toThrow(/Bad Request/);
});

it("retains complete outputs up to 4 KiB, then removes only enough to fit", () => {
  const input = report();
  const step = { ...input.steps[1], output: "é".repeat(2047) };
  input.steps = Array.from({ length: 64 }, () => ({ ...step }));
  const bounded = boundReport(input);
  expect(bounded.steps).toHaveLength(64);
  expect(bounded.stepsTruncated).toBe(false);
  expect(bounded.steps[0]).toMatchObject({ outputTruncated: true });
  expect(bounded.steps.at(-1)).toEqual(step);
  expect(Buffer.byteLength(JSON.stringify(bounded))).toBeLessThanOrEqual(256 * 1024);
});

it("rejects a second visit after failure but accepts a second device already in flight", () => {
  const { failure } = agentChangeFixture(userId);
  failure.devices.push(failure.devices[0]);
  failure.steps.push({ ...failure.steps[2], deviceIndex: 1 });
  expect(boundReport(failure)).toEqual(failure);
  failure.steps.push(failure.steps[2]);
  expect(() => boundReport(failure)).toThrow(/Bad Request/);
});

it("retains a successful sibling with a failed device when trimming a mixed visit", () => {
  const { success, failure } = agentChangeFixture(userId);
  success.devices.push(success.devices[0]);
  const siblings = [failure.steps[2], { ...success.steps[2], deviceIndex: 1 }];
  success.steps = [...siblings, ...Array.from({ length: 255 }, () => success.steps[3])];
  const bounded = boundReport(success);
  expect(bounded.stepsTruncated).toBe(true);
  expect(bounded.steps).toHaveLength(256);
  expect(bounded.steps.slice(0, 2)).toEqual(siblings);
});

it("refuses reports whose mandatory fields alone exceed the storage budget", () => {
  const { failure } = agentChangeFixture(userId);
  failure.steps[2].cellId = "X".repeat(256 * 1024);
  expect(() => boundReport(failure)).toThrow(/exceed/);
});

it("reads private reports only as the signed-in runner, even on a public workbook", async () => {
  const path = app.resolveOrpcPath(contract.agentChanges.getRunResult, { workbookId });
  const result = await store.recordRunResult(userId, report());
  const runId = result.report.runId;
  await app.get(path).withoutAuth().expect(401);
  const other = await app.createTestUser();
  await app.get(path).withAuth(other).expect(403);
  await app.database
    .insert(organizationMembers)
    .values({ organizationId: result.organizationId, userId: other, role: "member" });
  await app.get(path).withAuth(other).query({ runId }).expect(404);
  await app.get(path).withAuth(other).query({ runId, ranBy: userId }).expect(400);
  const response = await app.get(path).withAuth(userId).query({ runId }).expect(200);
  expect(zRunResult.parse(response.body)).toEqual(result);
  expect(response.headers["cache-control"]).toContain("no-store");
});

it("reads reports without taking account or workbook row locks", async () => {
  const first = await store.recordRunResult(userId, report());
  const auth = app.module.get(AuthorizationService);
  const check = vi.spyOn(auth, "can").mockImplementationOnce(async (...args) => {
    check.mockRestore();
    await app.database.transaction(async (tx) => {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for("update", { noWait: true });
      await tx
        .select({ id: workbooks.id })
        .from(workbooks)
        .where(eq(workbooks.id, workbookId))
        .for("update", { noWait: true });
    });
    return auth.can(...args);
  });
  expect(await store.getRunResult(userId, { workbookId })).toEqual(first);
});

it("returns the latest run by receipt time and looks up older runs by ID", async () => {
  const first = await store.recordRunResult(userId, report());
  const second = await store.recordRunResult(userId, { ...report(), runId: randomUUID() });
  expect(await store.getRunResult(userId, { workbookId })).toEqual(second);
  expect(await store.getRunResult(userId, first.report)).toEqual(first);
});
