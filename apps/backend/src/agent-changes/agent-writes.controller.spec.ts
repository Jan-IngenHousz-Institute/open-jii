import { randomUUID } from "node:crypto";

import { agentWrites } from "@repo/database";

import { TestHarness } from "../test/test-harness";

describe("Connected app activity", () => {
  const app = TestHarness.App;
  const path = "/api/v1/agent-changes/writes";
  beforeAll(async () => app.setup());
  afterAll(async () => app.teardown());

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
