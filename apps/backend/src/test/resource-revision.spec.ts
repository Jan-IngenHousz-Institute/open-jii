import { z } from "zod";

import { contract } from "@repo/api/contract";
import { zRowRevision } from "@repo/api/shared/revision";

import { TestHarness } from "./test-harness";

const app = TestHarness.App;
beforeAll(async () => {
  await app.setup();
});
beforeEach(async () => app.beforeEach());
afterEach(() => app.afterEach());
afterAll(async () => app.teardown());

it.each(["workbook", "macro", "protocol"] as const)(
  "accepts only one concurrent %s save per revision",
  async (kind) => {
    const userId = await app.createTestUser();
    const data = { createdBy: userId, name: "Original" };
    const resource =
      kind === "macro"
        ? await app.createMacro(data)
        : kind === "protocol"
          ? await app.createProtocol(data)
          : await app.createWorkbook(data);
    expect(resource.revision).toBe("1");
    const route =
      kind === "macro"
        ? contract.macros.updateMacro
        : kind === "protocol"
          ? contract.protocols.updateProtocol
          : contract.workbooks.updateWorkbook;
    const path = app.resolveOrpcPath(route, { id: resource.id });
    const update = (name: string | undefined, expectedRevision?: string) =>
      (kind === "macro" ? app.put(path) : app.patch(path))
        .withAuth(userId)
        .send({ name, expectedRevision });
    await update(undefined, "1").expect(400);
    const results = await Promise.all([update("First", "1"), update("Second", "1")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)?.body).toMatchObject({
      code: "stale_source",
      message: expect.stringMatching(/Refresh/) as unknown,
    });
    const read = z.object({ name: z.string(), revision: zRowRevision });
    const winner = read.parse(results.find((r) => r.status === 200)?.body);
    expect(winner.revision).toBe("2");
    await update("Invalid", "999999999999999999999999").expect(409);
    expect(read.parse((await app.get(path).withAuth(userId).expect(200)).body)).toEqual(winner);
    expect(read.parse((await update("Legacy").expect(200)).body).revision).toBe("3");
  },
);
