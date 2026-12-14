import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import { agentWrites, workbookVersions } from "@repo/database";

import { AgentChangeStore } from "../agent-changes/agent-change-store.service";
import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { assertSuccess } from "../common/utils/fp-utils";
import { AttachWorkbookUseCase } from "../experiments/application/use-cases/attach-workbook/attach-workbook";
import { TestHarness } from "../test/test-harness";
import type { MockAnalyticsAdapter } from "../test/test-harness";
import { connectWriteClient } from "./test-write-client";

const app = TestHarness.App;
let userId: string;
let connection: Awaited<ReturnType<typeof connectWriteClient>>;

beforeAll(async () =>
  app.setup({ mock: { AnalyticsAdapter: true }, useProductionBodyParser: true }),
);
beforeEach(async () => {
  await app.beforeEach();
  const analytics: MockAnalyticsAdapter = app.module.get(AnalyticsAdapter);
  analytics.setFlag(FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS, true);
  userId = await app.createTestUser();
  connection = await connectWriteClient(app.application, userId, app.module.get(AgentChangeStore));
});
afterEach(async () => {
  await connection.close();
  app.afterEach();
});
afterAll(async () => app.teardown());

const operations = {
  "macros.updateMacro": contract.macros.updateMacro,
  "protocols.updateProtocol": contract.protocols.updateProtocol,
  "workbooks.updateWorkbook": contract.workbooks.updateWorkbook,
  "workbooks.publishWorkbookVersion": contract.workbooks.publishWorkbookVersion,
  "experiments.setWorkbookVersion": contract.experiments.setWorkbookVersion,
};

type Operation = keyof typeof operations;
type Input = { id: string } & Record<string, string>;

function web(name: Operation, { id, ...body }: Input) {
  const route = operations[name];
  const path = app.resolveOrpcPath(route, { id });
  const method = route["~orpc"].route.method;
  const request =
    method === "PUT" ? app.put(path) : method === "PATCH" ? app.patch(path) : app.post(path);
  return request.withAuth(userId).send(body);
}

function call(name: Operation, input: Input, idempotencyKey?: string) {
  return connection.client.callTool({
    name: "call_operation",
    arguments: { name, input, idempotencyKey },
  });
}

async function refused(name: Operation, input: Input, status: 403 | 409) {
  const response = await web(name, input).expect(status);
  const agent = await call(
    name,
    input,
    name === "workbooks.publishWorkbookVersion" ? crypto.randomUUID() : undefined,
  );
  expect(agent.isError).toBe(true);
  if (status === 409) {
    expect(response.body).toMatchObject({ code: "stale_source" });
    expect(agent.structuredContent).toEqual({ code: "stale_source" });
    expect(JSON.stringify(agent.content)).toContain("Refresh");
  } else {
    const { message } = z.object({ message: z.string().min(1) }).parse(response.body);
    expect(agent.content).toEqual([{ type: "text", text: message }]);
  }
}

it.each(["macros.updateMacro", "protocols.updateProtocol", "workbooks.updateWorkbook"] as const)(
  "returns the full web edit and refuses stale and unauthorized saves for %s",
  async (name) => {
    const create = (createdBy: string) => {
      const data = { name: "Private design", createdBy, visibility: "private" as const };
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
    const second = await call(name, { ...input, expectedRevision: saved.revision });
    const read = await app
      .get(app.resolveOrpcPath(operations[name], { id }))
      .withAuth(userId)
      .expect(200);
    const current = z
      .object({ revision: z.literal("3"), updatedAt: z.iso.datetime() })
      .parse(read.body);
    expect(second.structuredContent).toEqual({ result: { ...saved, ...current } });
    await refused(name, input, 409);
    const other = await create(await app.createTestUser());
    await refused(name, { ...input, id: other.id }, 403);
    const writes = await app.database.select().from(agentWrites);
    expect(writes).toHaveLength(3);
    expect(writes).toContainEqual(
      expect.objectContaining({
        operation: name,
        targetId: id,
        beforeRevision: "2",
        afterRevision: "3",
        outcome: "succeeded",
      }),
    );
    expect(writes.filter((row) => row.outcome === "failed")).toHaveLength(2);
    expect(JSON.stringify(writes)).not.toContain(input.name);
    for (const row of writes) z.uuid().parse(row.requestId);
  },
);

it("publishes the same version as the web API and replays its complete snapshot", async () => {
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
  expect(published.structuredContent).toEqual({ result: first.body as unknown });
  expect((await call(name, input, key)).structuredContent).toEqual(published.structuredContent);
  expect(await app.database.select().from(workbookVersions)).toHaveLength(1);
  expect(await app.database.select().from(agentWrites)).toHaveLength(1);
  expect(connection.begin.mock.calls[0][0]).toMatchObject({
    idempotencyKey: key,
    replayAction: "update",
  });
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
  const { experiment } = await app.createExperiment({ name: "Light", userId });
  const workbook = await app.createWorkbook({ name: "Draft", createdBy: userId });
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
  expect((await call(name, input)).structuredContent).toEqual({ result: moved.body as unknown });
  await refused(name, input, 409);
  const { experiment: other } = await app.createExperiment({
    name: "Other",
    userId: await app.createTestUser(),
  });
  await refused(name, { ...input, id: other.id }, 403);
});
