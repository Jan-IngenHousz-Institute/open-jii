import { getOpenAPIMeta } from "@orpc/openapi";
import { symmetricDecrypt } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import type * as AuthServer from "@repo/auth/server";
import { agentWrites, eq, sessions, verifications } from "@repo/database";

import { WEB_ORIGIN } from "../../test/assistant/answer-client";
import { TestHarness } from "../../test/test-harness";

describe("a route for signed-in people only", () => {
  const app = TestHarness.App;
  let auth: typeof AuthServer.auth;

  beforeAll(async () => {
    await app.setup();
    ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
  });
  beforeEach(async () => {
    await app.beforeEach();
    app.sessionLookup.mockImplementation((input: Parameters<typeof auth.api.getSession>[0]) =>
      auth.api.getSession(input),
    );
  });
  afterEach(() => app.afterEach());
  afterAll(() => app.teardown());

  /** Someone signed in with a real cookie and holding an API key. The route returns their ID. */
  async function person() {
    const email = `${randomUUID()}@example.com`;
    const userId = await app.createTestUser({ email, emailVerified: true });
    const { key } = await auth.api.createApiKey({ body: { name: "Script", userId } });
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const [{ value }] = await app.database
      .select()
      .from(verifications)
      .where(eq(verifications.identifier, `sign-in-otp-${email}`));
    const { secret } = await auth.$context;
    const otp = await symmetricDecrypt({ key: secret, data: value.split(":")[0] });
    const { headers, response } = await auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    const cookie = headers.getSetCookie().map((line) => line.split(";", 1)[0]);
    const connected = { clientId: randomUUID(), clientName: "Notebook" };
    await app.database
      .insert(agentWrites)
      .values({ ...connected, userId, operation: "macros.createMacro", requestId: randomUUID() });
    return { userId, key, cookie: cookie.join("; "), token: response.token };
  }

  const read = (headers: Record<string, string>) =>
    request(app.application.getHttpServer()).get("/api/v1/agent-changes/disconnected").set(headers);

  it("answers the person in the cookie, also beside someone else's API key", async () => {
    const reader = await person();
    const other = await person();
    const cookie = { cookie: reader.cookie };
    for (const headers of [cookie, { ...cookie, "x-api-key": other.key }]) {
      const response = await read(headers).expect(200);
      expect(response.body).toMatchObject([{ userId: reader.userId }]);
    }
  });

  it.each(Object.entries({ ...contract.agentWrites, ...contract.assistant }))(
    "%s refuses an API key, a bearer token and nothing at all",
    async (_, route) => {
      const { key, token } = await person();
      const { method = "" } = getOpenAPIMeta(route) ?? {};
      const send = (headers: Record<string, string>) =>
        request(app.application.getHttpServer())
          [z.enum(["get", "post", "put", "patch", "delete"]).parse(method.toLowerCase())](
            app.resolveOrpcPath(route, { id: randomUUID(), turnId: randomUUID() }),
          )
          .set({ origin: WEB_ORIGIN, ...headers });
      const refused = await send({ "x-api-key": key }).expect(403);
      expect(refused.body).toMatchObject({ message: "Forbidden resource" });
      await send({ authorization: `Bearer ${token}` }).expect(401);
      await send({}).expect(401);
    },
  );

  it("refuses an ended session whose cookie is still cached", async () => {
    const { userId, cookie } = await person();
    await app.database.delete(sessions).where(eq(sessions.userId, userId));
    const cached = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(cached?.user.id).toBe(userId);
    await read({ cookie }).expect(403);
  });
});
