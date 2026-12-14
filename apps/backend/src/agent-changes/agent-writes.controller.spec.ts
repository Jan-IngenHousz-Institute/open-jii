import { randomUUID } from "node:crypto";

import { agentWrites, eq, oauthClients, oauthConsents, workbooks } from "@repo/database";

import { TestHarness } from "../test/test-harness";

describe("Connected app activity", () => {
  const app = TestHarness.App;
  const path = "/api/v1/agent-changes/writes";
  beforeAll(async () => app.setup());
  afterAll(async () => app.teardown());

  it("retains the action but hides the target once the researcher loses read access", async () => {
    const userId = await app.createTestUser();
    const owner = await app.createTestUser();
    const workbook = await app.createWorkbook({
      createdBy: owner,
      name: "Leaf measurements",
      visibility: "public",
    });
    const clientId = randomUUID();
    const action = { operation: "workbooks.updateWorkbook", outcome: "succeeded" as const };
    await app.database.insert(agentWrites).values({
      userId,
      clientId,
      clientName: "Notebook",
      ...action,
      targetKind: "workbook",
      targetId: workbook.id,
      requestId: randomUUID(),
      afterRevision: "2",
    });
    const list = () =>
      app
        .get(path)
        .withAuth(userId)
        .unset("Authorization")
        .set("Cookie", "test=mock")
        .query({ clientId })
        .expect(200);
    const visible = await list();
    expect(visible.body).toMatchObject({
      items: [{ ...action, targetName: workbook.name, targetId: workbook.id }],
    });
    await app.database
      .update(workbooks)
      .set({ name: "Renamed measurements" })
      .where(eq(workbooks.id, workbook.id));
    expect((await list()).body).toMatchObject({
      items: [{ ...action, targetName: "Renamed measurements", targetId: workbook.id }],
    });
    await app.database
      .update(workbooks)
      .set({ visibility: "private" })
      .where(eq(workbooks.id, workbook.id));
    const hidden = await list();
    expect(hidden.body).toMatchObject({
      items: [{ ...action, targetId: null }],
    });
    expect(hidden.body).toHaveProperty("items.0.createdAt", expect.any(String));
    expect(hidden.body).not.toHaveProperty("items.0.targetName");
  });

  it("links a readable unnamed device without returning its serial number", async () => {
    const userId = await app.createTestUser();
    const device = await app.createIotDevice({ createdBy: userId, name: null });
    const clientId = randomUUID();
    await app.database.insert(agentWrites).values({
      userId,
      clientId,
      clientName: "Notebook",
      operation: "sharing.createGrant",
      targetKind: "device",
      targetId: device.id,
      requestId: randomUUID(),
    });
    const result = await app
      .get(path)
      .withAuth(userId)
      .unset("Authorization")
      .set("Cookie", "test=mock")
      .query({ clientId })
      .expect(200);
    expect(result.body).toMatchObject({ items: [{ targetId: device.id, targetKind: "device" }] });
    expect(result.body).not.toHaveProperty("items.0.targetName");
    expect(result.text).not.toContain(device.serialNumber);
  });

  it("keeps only the researcher's recently disconnected apps, once per client", async () => {
    const userId = await app.createTestUser();
    const other = await app.createTestUser();
    const clientId = randomUUID();
    const clientName = "Notebook";
    const action = {
      clientId,
      userId,
      clientName,
      operation: "workbooks.createWorkbook",
      targetKind: "workbook" as const,
    };
    const today = new Date();
    await app.database
      .insert(oauthClients)
      .values({ clientId, name: clientName, redirectUris: [] });
    await app.database
      .insert(oauthConsents)
      .values({ clientId, userId, scopes: ["openjii:read"], createdAt: today, updatedAt: today });
    await app.database.insert(agentWrites).values([
      { ...action, requestId: randomUUID() },
      { ...action, requestId: randomUUID() },
      { ...action, userId: other, clientId: randomUUID(), requestId: randomUUID() },
      {
        ...action,
        clientId: randomUUID(),
        requestId: randomUUID(),
        createdAt: new Date(today.getTime() - 91 * 86400000),
      },
    ]);
    const url = "/api/v1/agent-changes/disconnected";
    const history = () =>
      app.get(url).withAuth(userId).unset("Authorization").set("Cookie", "test=mock").expect(200);
    try {
      expect((await history()).body).toEqual([]);
      await app.database.delete(oauthConsents).where(eq(oauthConsents.clientId, clientId));
      expect((await history()).body).toEqual([{ clientId, userId, clientName }]);
      await app.get(url).withAuth(userId).expect(403);
      await app.get(url).withoutAuth().expect(401);
    } finally {
      await app.database.delete(oauthClients).where(eq(oauthClients.clientId, clientId));
    }
  });

  it("only lists the signed-in researcher's writes for the selected client", async () => {
    const userId = await app.createTestUser();
    const other = await app.createTestUser();
    const clientId = randomUUID();
    const entry = {
      userId,
      clientId,
      clientName: "Notebook",
      operation: "macros.createMacro",
      targetKind: "macro" as const,
    };
    await app.database.insert(agentWrites).values([
      { ...entry, requestId: randomUUID() },
      { ...entry, requestId: randomUUID(), userId: other },
      { ...entry, requestId: randomUUID(), clientId: randomUUID() },
    ]);
    const result = await app
      .get(path)
      .withAuth(userId)
      .unset("Authorization")
      .set("Cookie", "test=mock")
      .query({ clientId, page: 1, pageSize: 5 })
      .expect(200);
    expect(result.body).toMatchObject({ totalCount: 1, items: [{ ...entry, outcome: "pending" }] });
    await app.get(path).withAuth(userId).query({ clientId }).expect(403);
    await app
      .get(path)
      .withApiKey(userId, { id: randomUUID(), key: randomUUID() })
      .query({ clientId })
      .expect(403);
    await app.get(path).withoutAuth().query({ clientId }).expect(401);
  });
});
