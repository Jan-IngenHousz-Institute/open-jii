import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { contract } from "@repo/api/contract";
import { openJiiEmailOTP } from "@repo/auth/email-otp";
import { authSchema, sharedAuthOptions } from "@repo/auth/options";
import { assistantPreferences, db } from "@repo/database";

import { InteractiveSessionGuard } from "../../common/guards/interactive-session.guard";
import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { WEB_ORIGIN } from "../../test/assistant/answer-client";
import { TestHarness } from "../../test/test-harness";

const OLD_EMAIL = "in-cohort@example.com";
const NEW_EMAIL = "outside-cohort@example.com";

let lastCode = "";

// A real instance on the test database, so the cookies carry Better Auth's own session cache.
const auth = betterAuth({
  ...sharedAuthOptions,
  secret: "assistant-session-spec-secret-0123456789abcdef",
  baseURL: "http://localhost:3020",
  database: drizzleAdapter(db, { provider: "pg", schema: authSchema }),
  plugins: [
    openJiiEmailOTP({
      playReview: { email: undefined, otp: undefined },
      sendEmail: ({ otp }) => {
        lastCode = otp;
        return Promise.resolve();
      },
    }),
  ],
});

describe("a researcher signed in to two browsers", () => {
  const app = TestHarness.App;
  const path = app.resolveOrpcPath(contract.assistant.updatePreferences);

  beforeAll(() => app.setup());
  beforeEach(async () => {
    await app.beforeEach();
    app.sessionLookup.mockImplementation((input: Parameters<typeof auth.api.getSession>[0]) =>
      auth.api.getSession(input),
    );
    vi.spyOn(app.module.get(AnalyticsAdapter), "isFeatureFlagEnabled").mockImplementation(
      (_, user) => Promise.resolve(user.email === OLD_EMAIL),
    );
  });
  afterEach(() => app.afterEach());
  afterAll(() => app.teardown());

  async function signIn(): Promise<string> {
    await auth.api.sendVerificationOTP({ body: { email: OLD_EMAIL, type: "sign-in" } });
    const { headers } = await auth.api.signInEmailOTP({
      body: { email: OLD_EMAIL, otp: lastCode },
      returnHeaders: true,
    });
    return headers
      .getSetCookie()
      .map((cookie) => cookie.split(";", 1)[0])
      .join("; ");
  }

  async function changeEmail(cookie: string) {
    const headers = new Headers({ cookie });
    await auth.api.requestEmailChangeEmailOTP({ body: { newEmail: NEW_EMAIL }, headers });
    await auth.api.changeEmailEmailOTP({ body: { newEmail: NEW_EMAIL, otp: lastCode }, headers });
  }

  it("loses the assistant in both once an email change takes them out of the cohort", async () => {
    const browserA = await signIn();
    const browserB = await signIn();
    await app
      .patch(path)
      .set({ Cookie: browserA, Origin: WEB_ORIGIN })
      .send({ allowChanges: false })
      .expect(200);
    await app.database.delete(assistantPreferences);

    await changeEmail(browserB);

    const cached = await auth.api.getSession({ headers: new Headers({ cookie: browserA }) });
    expect(cached?.user.email).toBe(OLD_EMAIL);
    await app
      .patch(path)
      .set({ Cookie: browserA, Origin: WEB_ORIGIN })
      .send({ allowChanges: true })
      .expect(403);
    expect(await app.database.select().from(assistantPreferences)).toEqual([]);

    const request = { method: "GET", headers: { cookie: browserA }, session: cached, user: null };
    const context = new ExecutionContextHost([request]);
    await expect(new InteractiveSessionGuard().canActivate(context)).resolves.toBe(true);
    expect(request.session?.user.email).toBe(NEW_EMAIL);
    expect(request.user).toBe(request.session?.user);
  });
});
