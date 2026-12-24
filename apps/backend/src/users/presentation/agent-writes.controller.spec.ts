import { randomUUID } from "node:crypto";
import request from "supertest";

import { agentWrites, eq, oauthClients, oauthConsents } from "@repo/database";

import { TestHarness } from "../../test/test-harness";

describe("Connected app activity", () => {
  const app = TestHarness.App;
  const path = "/api/v1/agent-changes/writes";
  beforeAll(async () => app.setup());
  afterAll(async () => app.teardown());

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
      await request(app.application.getHttpServer())
        .head(url)
        .set("Cookie", "test=mock")
        .expect(403);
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
    };
    const requestId = randomUUID();
    const [saved] = await app.database
      .insert(agentWrites)
      .values([
        { ...entry, requestId },
        { ...entry, requestId: randomUUID(), userId: other },
        { ...entry, requestId: randomUUID(), clientId: randomUUID() },
      ])
      .returning();
    const result = await app
      .get(path)
      .withAuth(userId)
      .unset("Authorization")
      .set("Cookie", "test=mock")
      .query({ clientId, page: 1, pageSize: 5 })
      .expect(200);
    expect(result.body).toMatchObject({
      totalCount: 1,
    });
    expect(result.body).toHaveProperty("items", [
      {
        ...entry,
        outcome: "pending",
        requestId,
        id: saved.id,
        createdAt: saved.createdAt.toISOString(),
      },
    ]);
    await app.get(path).withAuth(userId).query({ clientId }).expect(403);
    await app
      .get(path)
      .withApiKey(userId, { id: randomUUID(), key: randomUUID() })
      .query({ clientId })
      .expect(403);
    await app.get(path).withoutAuth().query({ clientId }).expect(401);
  });
});
