import { apiKey } from "@better-auth/api-key";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import type { BetterAuthPlugin } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createAuthMiddleware } from "better-auth/api";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";

import {
  PLAY_REVIEW_LOG_LINES,
  SIGN_IN_EMAIL_FAILED_LOG_LINE,
  openJiiEmailOTP,
} from "./email-otp.ts";

const REVIEW_EMAIL = "reviewer@example.com";
const REVIEW_OTP = "482913";
const OTHER_EMAIL = "researcher@example.com";
const REVIEW_LOG_LINE = "Issued the Play review sign-in code without sending an email";

type RequestableOTPType = "sign-in" | "email-verification" | "forget-password";

interface PlayReviewSettings {
  email: string | undefined;
  otp: string | undefined;
}

const configured: PlayReviewSettings = { email: REVIEW_EMAIL, otp: REVIEW_OTP };
const unconfigured: PlayReviewSettings = { email: undefined, otp: undefined };
const NON_SIGN_IN_TYPES: RequestableOTPType[] = ["email-verification", "forget-password"];
const AUTH_URL = "http://localhost:3020/api/v1/auth";

/** Everything the library's logger was handed, error messages included; JSON would drop them. */
const everythingLogged = (log: ReturnType<typeof vi.fn>) => inspect(log.mock.calls, { depth: 10 });

const repoRoot = resolve(import.meta.dirname, "../../..");
const playReviewModulePath = "infrastructure/modules/play-review-sign-in/main.tf";
const backendEnvPaths = ["infrastructure/env/dev/main.tf", "infrastructure/env/prod/main.tf"];

type RequestHookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * A plugin whose after hook on the request route runs before openJiiEmailOTP's, to look at
 * or change what that hook will find.
 */
function beforeOurRequestHook(run: (ctx: RequestHookContext) => Promise<void> | void) {
  return {
    id: "before-our-request-hook",
    hooks: {
      after: [
        {
          matcher: (context: { path?: string }) =>
            context.path === "/email-otp/request-email-change",
          handler: createAuthMiddleware(async (ctx) => {
            await run(ctx);
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

function createAuth(playReview: PlayReviewSettings, plugins: BetterAuthPlugin[] = []) {
  const sendEmail = vi.fn((_message: { email: string; otp: string; type: string }) =>
    Promise.resolve(),
  );
  const log = vi.fn();
  const tables = {
    user: [],
    session: [],
    account: [],
    verification: [],
    apikey: [],
    passkey: [],
  };

  const auth = betterAuth({
    baseURL: "http://localhost:3020",
    basePath: "/api/v1/auth",
    secret: "email-otp-test-secret-0123456789abcdef",
    logger: { level: "info", log },
    database: memoryAdapter(tables),
    user: {
      changeEmail: { enabled: true },
      additionalFields: { registered: { type: "boolean", defaultValue: false, required: false } },
    },
    plugins: [
      ...plugins,
      openJiiEmailOTP({ playReview, sendEmail }),
      apiKey(),
      passkey({ rpID: "localhost", rpName: "openJII", origin: "http://localhost:3020" }),
    ],
  });

  async function requestCode(email: string, type: RequestableOTPType) {
    await auth.api.sendVerificationOTP({ body: { email, type } });
    const { otp } = await auth.api.getVerificationOTP({ query: { email, type } });
    return otp;
  }

  function signIn(email: string, otp: string) {
    return auth.api.signInEmailOTP({ body: { email, otp } });
  }

  function request(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
    const { method = "POST", body, cookie } = init;
    return auth.handler(
      new Request(`${AUTH_URL}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3020",
          ...(cookie ? { cookie } : {}),
        },
        ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
      }),
    );
  }

  function checkCode(email: string, otp: string) {
    return request("/email-otp/check-verification-otp", {
      body: { email, type: "sign-in", otp },
    });
  }

  async function sessionCookie(email: string) {
    const otp = await requestCode(email, "sign-in");
    if (!otp) {
      throw new Error(`Expected a sign-in code for ${email}`);
    }

    const { headers } = await auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    return headers
      .getSetCookie()
      .map((cookie) => cookie.split(";", 1)[0])
      .join("; ");
  }

  return { auth, requestCode, signIn, request, checkCode, sessionCookie, sendEmail, log, tables };
}

describe("openJiiEmailOTP", () => {
  it("issues the configured code to the review email and sends nothing", async () => {
    const { requestCode, sendEmail, log } = createAuth(configured);

    expect(await requestCode(REVIEW_EMAIL, "sign-in")).toBe(REVIEW_OTP);
    expect(await requestCode("Reviewer@Example.COM", "sign-in")).toBe(REVIEW_OTP);

    expect(sendEmail).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("info", REVIEW_LOG_LINE);
    expect(JSON.stringify(log.mock.calls)).not.toContain(REVIEW_OTP);
  });

  it("emails a generated code to every other address", async () => {
    const { requestCode, sendEmail } = createAuth(configured);

    const otp = await requestCode(OTHER_EMAIL, "sign-in");

    expect(otp).toMatch(/^\d{6}$/);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith({ email: OTHER_EMAIL, otp, type: "sign-in" });
  });

  it.each(NON_SIGN_IN_TYPES)("emails a generated %s code to the review email", async (type) => {
    const { requestCode, signIn, sendEmail } = createAuth(configured);
    await requestCode(REVIEW_EMAIL, "sign-in");
    await signIn(REVIEW_EMAIL, REVIEW_OTP);

    const otp = await requestCode(REVIEW_EMAIL, type);

    expect(otp).toMatch(/^\d{6}$/);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith({ email: REVIEW_EMAIL, otp, type });
  });

  it("treats the review email like any other when it is not configured", async () => {
    const { requestCode, sendEmail, log } = createAuth(unconfigured);

    const otp = await requestCode(REVIEW_EMAIL, "sign-in");

    expect(sendEmail).toHaveBeenCalledWith({ email: REVIEW_EMAIL, otp, type: "sign-in" });
    expect(log).not.toHaveBeenCalledWith("info", REVIEW_LOG_LINE);
  });

  it("refuses a partial configuration when it is built", () => {
    expect(() =>
      openJiiEmailOTP({
        playReview: { email: REVIEW_EMAIL, otp: undefined },
        sendEmail: () => Promise.resolve(),
      }),
    ).toThrow("AUTH_PLAY_REVIEW_EMAIL and AUTH_PLAY_REVIEW_OTP must be set together");
  });

  it("signs the reviewer in with the same code every time a code is requested", async () => {
    const { requestCode, signIn } = createAuth(configured);

    await requestCode(REVIEW_EMAIL, "sign-in");
    const first = await signIn(REVIEW_EMAIL, REVIEW_OTP);

    await expect(signIn(REVIEW_EMAIL, REVIEW_OTP)).rejects.toThrow("Invalid OTP");

    await requestCode(REVIEW_EMAIL, "sign-in");
    const second = await signIn(REVIEW_EMAIL, REVIEW_OTP);

    expect(second.user.id).toBe(first.user.id);
    expect(second.token).not.toBe(first.token);
  });

  it("stores the review code encrypted", async () => {
    const { requestCode, tables } = createAuth(configured);

    await requestCode(REVIEW_EMAIL, "sign-in");

    expect(tables.verification).toHaveLength(1);
    expect(JSON.stringify(tables.verification)).not.toContain(REVIEW_OTP);
  });

  it("offers no way to check a code without signing in", async () => {
    const { requestCode, checkCode } = createAuth(configured);
    await requestCode(REVIEW_EMAIL, "sign-in");

    const response = await checkCode(REVIEW_EMAIL, REVIEW_OTP);

    expect(response.status).toBe(404);
  });

  it("keeps the attempt limit on the review code", async () => {
    const { requestCode, signIn } = createAuth(configured);
    await requestCode(REVIEW_EMAIL, "sign-in");

    for (const wrongCode of ["000000", "111111", "222222"]) {
      await expect(signIn(REVIEW_EMAIL, wrongCode)).rejects.toThrow("Invalid OTP");
    }

    await expect(signIn(REVIEW_EMAIL, REVIEW_OTP)).rejects.toThrow("Too many attempts");

    await requestCode(REVIEW_EMAIL, "sign-in");
    const { user } = await signIn(REVIEW_EMAIL, REVIEW_OTP);

    expect(user.email).toBe(REVIEW_EMAIL);
  });

  it("refuses the review sign-in once the day's attempts are used up, even with the right code", async () => {
    const { requestCode, signIn, log } = createAuth(configured);
    for (let attempt = 0; attempt < 10; attempt++) {
      await requestCode(REVIEW_EMAIL, "sign-in");
      await signIn(REVIEW_EMAIL, REVIEW_OTP);
    }

    await requestCode(REVIEW_EMAIL, "sign-in");

    await expect(signIn(REVIEW_EMAIL, REVIEW_OTP)).rejects.toThrow("Too many sign-in attempts");
    expect(log).toHaveBeenCalledWith("warn", PLAY_REVIEW_LOG_LINES.signInRefused, {
      reason: "daily cap",
    });
  });

  it("counts neither a body without a code nor one with a numeric code against the cap", async () => {
    const { request, requestCode, signIn, log } = createAuth(configured);
    for (let attempt = 0; attempt < 10; attempt++) {
      await request("/sign-in/email-otp", { body: { email: REVIEW_EMAIL } });
    }
    await request("/sign-in/email-otp", { body: { email: REVIEW_EMAIL, otp: 482913 } });

    await requestCode(REVIEW_EMAIL, "sign-in");
    const { user } = await signIn(REVIEW_EMAIL, REVIEW_OTP);

    expect(user.email).toBe(REVIEW_EMAIL);
    expect(log).not.toHaveBeenCalledWith("warn", PLAY_REVIEW_LOG_LINES.signInRefused, {
      reason: "daily cap",
    });
  });

  it("does not count other addresses' sign-ins against the review cap", async () => {
    const { requestCode, signIn } = createAuth(configured);
    for (let attempt = 0; attempt < 11; attempt++) {
      const otp = await requestCode(OTHER_EMAIL, "sign-in");
      if (!otp) {
        throw new Error("Expected a sign-in code for the other address");
      }

      await signIn(OTHER_EMAIL, otp);
    }

    await requestCode(REVIEW_EMAIL, "sign-in");
    const { user } = await signIn(REVIEW_EMAIL, REVIEW_OTP);

    expect(user.email).toBe(REVIEW_EMAIL);
  });

  it("logs a failed review sign-in with its reason and without the address", async () => {
    const { requestCode, signIn, log } = createAuth(configured);
    await requestCode(REVIEW_EMAIL, "sign-in");

    await expect(signIn(REVIEW_EMAIL, "000000")).rejects.toThrow("Invalid OTP");

    expect(log).toHaveBeenCalledWith("warn", PLAY_REVIEW_LOG_LINES.signInFailed, {
      reason: "INVALID_OTP",
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain(REVIEW_EMAIL);
  });

  it("logs a successful review sign-in, and nothing for other addresses", async () => {
    const { requestCode, signIn, log } = createAuth(configured);
    const otherOtp = await requestCode(OTHER_EMAIL, "sign-in");
    if (!otherOtp) {
      throw new Error("Expected a sign-in code for the other address");
    }
    await signIn(OTHER_EMAIL, otherOtp);

    expect(log).not.toHaveBeenCalledWith("info", PLAY_REVIEW_LOG_LINES.signInSucceeded);

    await requestCode(REVIEW_EMAIL, "sign-in");
    await signIn(REVIEW_EMAIL, REVIEW_OTP);

    expect(log).toHaveBeenCalledWith("info", PLAY_REVIEW_LOG_LINES.signInSucceeded);
  });

  it.each([
    ["POST", "/api-key/create"],
    ["GET", "/passkey/generate-register-options"],
    ["POST", "/passkey/verify-registration"],
    ["POST", "/link-social"],
    ["POST", "/change-email"],
    ["POST", "/email-otp/request-email-change"],
    ["POST", "/email-otp/change-email"],
  ])("refuses %s %s for the review account and logs it", async (method, path) => {
    const { request, sessionCookie, log } = createAuth(configured);
    const cookie = await sessionCookie(REVIEW_EMAIL);

    const response = await request(path, { method, cookie, body: { name: "Laptop" } });

    expect(response.status).toBe(403);
    expect(log).toHaveBeenCalledWith("warn", PLAY_REVIEW_LOG_LINES.newSignInMethodRefused, {
      path,
    });
  });

  it.each([
    ["POST", "/api-key/create"],
    ["GET", "/passkey/generate-register-options"],
  ])("still lets everyone else use %s %s", async (method, path) => {
    const { request, sessionCookie } = createAuth(configured);
    const cookie = await sessionCookie(OTHER_EMAIL);

    const response = await request(path, { method, cookie, body: { name: "Laptop" } });

    expect(response.status).toBe(200);
  });

  it("logs a code email that failed to send, without the address", async () => {
    const { auth, sendEmail, log } = createAuth(unconfigured);
    sendEmail.mockRejectedValueOnce(
      Object.assign(new Error(`rejected ${OTHER_EMAIL}`), { code: "EAUTH" }),
    );

    // Better Auth answers success either way, so the person is told a code is on its way.
    await expect(
      auth.api.sendVerificationOTP({ body: { email: OTHER_EMAIL, type: "sign-in" } }),
    ).resolves.toEqual({ success: true });

    expect(log).toHaveBeenCalledWith("error", SIGN_IN_EMAIL_FAILED_LOG_LINE, {
      type: "sign-in",
      code: "EAUTH",
    });
    expect(
      log.mock.calls.filter(([, message]) => message === SIGN_IN_EMAIL_FAILED_LOG_LINE),
    ).toHaveLength(1);
    expect(everythingLogged(log)).not.toContain(OTHER_EMAIL);
  });

  it("logs the error's name when the email server gives no code", async () => {
    const { auth, sendEmail, log } = createAuth(unconfigured);
    sendEmail.mockRejectedValueOnce(new TypeError("fetch failed"));

    await auth.api.sendVerificationOTP({ body: { email: OTHER_EMAIL, type: "sign-in" } });

    expect(log).toHaveBeenCalledWith("error", SIGN_IN_EMAIL_FAILED_LOG_LINE, {
      type: "sign-in",
      code: "TypeError",
    });
    expect(everythingLogged(log)).not.toContain("fetch failed");
  });

  it("matches the failed code email in each environment's metric filter", () => {
    for (const path of backendEnvPaths) {
      const env = readFileSync(join(repoRoot, path), "utf8");

      expect(env).toContain(`\\"${SIGN_IN_EMAIL_FAILED_LOG_LINE}\\"`);
    }
  });

  it("matches every line it logs in the backend's metric filter", () => {
    const filter = readFileSync(join(repoRoot, playReviewModulePath), "utf8");

    for (const line of Object.values(PLAY_REVIEW_LOG_LINES)) {
      expect(filter).toContain(`?\\"${line}\\"`);
    }
  });

  describe("changing the address with a code", () => {
    const ORCID_ID = "0000-0002-1825-0097";
    const NEW_EMAIL = "carol@uni.edu";
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;

    function ageSessions(auth: ReturnType<typeof createAuth>, byMs: number) {
      for (const session of auth.tables.session as Record<string, unknown>[]) {
        session.createdAt = new Date(Date.now() - byMs);
      }
    }

    /** The account a private-email ORCID sign-up leaves: the iD as its email, unverified. */
    async function orcidSignUp(auth: ReturnType<typeof createAuth>) {
      const cookie = await auth.sessionCookie("signing-up@example.com");
      const user = (auth.tables.user as Record<string, unknown>[]).find(
        (row) => row.email === "signing-up@example.com",
      );
      if (!user) throw new Error("Expected the signing-up user");
      Object.assign(user, { email: ORCID_ID, emailVerified: false, registered: false });
      (auth.tables.account as Record<string, unknown>[]).push({
        id: "orcid-row",
        userId: user.id,
        providerId: "orcid",
        accountId: ORCID_ID,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      auth.sendEmail.mockClear();
      return { cookie, user };
    }

    function sentCode(sendEmail: ReturnType<typeof createAuth>["sendEmail"]) {
      const { calls } = sendEmail.mock;
      if (calls.length === 0) throw new Error("Expected a code to have been sent");
      return calls[calls.length - 1][0];
    }

    it("gives an ORCID sign-up an address, verified, keeping its ORCID row and its session", async () => {
      const auth = createAuth(unconfigured);
      const { cookie, user } = await orcidSignUp(auth);
      const sessionsBefore = [...auth.tables.session];

      const requested = await auth.request("/email-otp/request-email-change", {
        cookie,
        body: { newEmail: "Carol@Uni.EDU" },
      });
      expect(requested.status).toBe(200);
      const { otp, ...sent } = sentCode(auth.sendEmail);
      expect(sent).toEqual({ email: NEW_EMAIL, type: "change-email" });

      const wrong = await auth.request("/email-otp/change-email", {
        cookie,
        body: { newEmail: NEW_EMAIL, otp: otp === "000000" ? "111111" : "000000" },
      });
      expect(wrong.status).toBe(400);
      expect(user).toMatchObject({ email: ORCID_ID, emailVerified: false });

      const changed = await auth.request("/email-otp/change-email", {
        cookie,
        body: { newEmail: NEW_EMAIL, otp },
      });
      expect(changed.status).toBe(200);
      expect(user).toMatchObject({ email: NEW_EMAIL, emailVerified: true });
      expect(auth.tables.account).toEqual([expect.objectContaining({ id: "orcid-row" })]);
      expect(auth.tables.session).toEqual(sessionsBefore);

      const session = await auth.request("/get-session", { method: "GET", cookie });
      expect(await session.json()).toMatchObject({
        user: { email: NEW_EMAIL, emailVerified: true },
      });
    });

    it("refuses an address another account holds before sending anything", async () => {
      const auth = createAuth(unconfigured);
      await auth.sessionCookie(OTHER_EMAIL);
      const { cookie, user } = await orcidSignUp(auth);

      const response = await auth.request("/email-otp/request-email-change", {
        cookie,
        body: { newEmail: OTHER_EMAIL.toUpperCase() },
      });

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        message: "This email is already associated with another account",
      });
      expect(auth.sendEmail).not.toHaveBeenCalled();
      expect(user.email).toBe(ORCID_ID);
    });

    async function changeAddress(auth: ReturnType<typeof createAuth>, cookie: string) {
      const requested = await auth.request("/email-otp/request-email-change", {
        cookie,
        body: { newEmail: NEW_EMAIL },
      });
      if (requested.status !== 200) return { requested: requested.status, changed: undefined };

      const { otp } = sentCode(auth.sendEmail);
      const changed = await auth.request("/email-otp/change-email", {
        cookie,
        body: { newEmail: NEW_EMAIL, otp },
      });
      return { requested: requested.status, changed: changed.status };
    }

    it("lets a registered account whose email is an ORCID iD take an address", async () => {
      const auth = createAuth(unconfigured);
      const { cookie, user } = await orcidSignUp(auth);
      user.registered = true;

      expect(await changeAddress(auth, cookie)).toEqual({ requested: 200, changed: 200 });
      expect(user).toMatchObject({ email: NEW_EMAIL, emailVerified: true });
    });

    // The library's runInBackgroundOrAwait logs a rejected send and answers success.
    it("waits out registration's failed code email and logs it", async () => {
      const auth = createAuth(unconfigured);
      const { cookie, user } = await orcidSignUp(auth);
      auth.sendEmail.mockRejectedValueOnce(
        Object.assign(new Error(`rejected ${NEW_EMAIL}`), { code: "EAUTH" }),
      );

      const response = await auth.request("/email-otp/request-email-change", {
        cookie,
        body: { newEmail: NEW_EMAIL },
      });

      expect(response.status).toBe(200);
      expect(auth.log).toHaveBeenCalledWith("error", SIGN_IN_EMAIL_FAILED_LOG_LINE, {
        type: "change-email",
        code: "EAUTH",
      });
      expect(everythingLogged(auth.log)).not.toContain(NEW_EMAIL);
      expect(user.email).toBe(ORCID_ID);
    });

    it("keeps registration's request open until its code email has gone", async () => {
      const auth = createAuth(unconfigured);
      const { cookie } = await orcidSignUp(auth);
      let deliver = () => undefined as void;
      auth.sendEmail.mockReturnValueOnce(new Promise<void>((resolve) => (deliver = resolve)));

      const answered = auth.request("/email-otp/request-email-change", {
        cookie,
        body: { newEmail: NEW_EMAIL },
      });
      const early = await Promise.race([
        answered.then(() => "answered"),
        new Promise((resolve) => setTimeout(() => resolve("waiting"), 300)),
      ]);
      deliver();

      expect(early).toBe("waiting");
      expect((await answered).status).toBe(200);
    });

    it("lets a registration on an old session take an address", async () => {
      const auth = createAuth(unconfigured);
      const { cookie, user } = await orcidSignUp(auth);
      ageSessions(auth, ONE_DAY_MS * 2);

      expect(await changeAddress(auth, cookie)).toEqual({ requested: 200, changed: 200 });
      expect(user).toMatchObject({ email: NEW_EMAIL, emailVerified: true });
    });

    describe("for an account that has an address", () => {
      const CURRENT_EMAIL = "amara@knust.edu.gh";

      async function addressAccount(auth: ReturnType<typeof createAuth>, email: string) {
        const cookie = await auth.sessionCookie(email);
        const user = (auth.tables.user as Record<string, unknown>[]).find(
          (row) => row.email === email,
        );
        if (!user) throw new Error(`Expected the user for ${email}`);
        auth.sendEmail.mockClear();
        return { cookie, user };
      }

      function wrongCodeFor(otp: string | undefined) {
        return otp === "000000" ? "111111" : "000000";
      }

      it("changes the address, verified, after the code sent to the new one, keeping the session", async () => {
        const auth = createAuth(unconfigured);
        const { cookie, user } = await addressAccount(auth, CURRENT_EMAIL);
        const sessionsBefore = [...auth.tables.session];

        const requested = await auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: "Carol@Uni.EDU" },
        });
        expect(requested.status).toBe(200);
        const { otp, ...sent } = sentCode(auth.sendEmail);
        expect(sent).toEqual({ email: NEW_EMAIL, type: "change-email" });

        const wrong = await auth.request("/email-otp/change-email", {
          cookie,
          body: { newEmail: NEW_EMAIL, otp: wrongCodeFor(otp) },
        });
        expect(wrong.status).toBe(400);
        expect(user).toMatchObject({ email: CURRENT_EMAIL, emailVerified: true });

        const changed = await auth.request("/email-otp/change-email", {
          cookie,
          body: { newEmail: NEW_EMAIL, otp },
        });
        expect(changed.status).toBe(200);
        expect(user).toMatchObject({ email: NEW_EMAIL, emailVerified: true });
        expect(auth.tables.session).toEqual(sessionsBefore);

        const session = await auth.request("/get-session", { method: "GET", cookie });
        expect(await session.json()).toMatchObject({
          user: { id: user.id, email: NEW_EMAIL, emailVerified: true },
        });

        const signInCode = await auth.requestCode(NEW_EMAIL, "sign-in");
        if (!signInCode) throw new Error("Expected a sign-in code for the new address");
        const signedIn = await auth.signIn(NEW_EMAIL, signInCode);
        expect(signedIn.user.id).toBe(user.id);
        expect(auth.tables.user).toHaveLength(1);
      });

      it("keeps the old address signing in to the same account until the code is entered", async () => {
        const auth = createAuth(unconfigured);
        const { cookie, user } = await addressAccount(auth, CURRENT_EMAIL);

        const requested = await auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: NEW_EMAIL },
        });
        expect(requested.status).toBe(200);

        const otp = await auth.requestCode(CURRENT_EMAIL, "sign-in");
        if (!otp) throw new Error("Expected a sign-in code for the old address");
        const signedIn = await auth.signIn(CURRENT_EMAIL, otp);

        expect(signedIn.user.id).toBe(user.id);
        expect(auth.tables.user).toHaveLength(1);
      });

      it.each(["/email-otp/request-email-change", "/email-otp/change-email"])(
        "refuses %s on a session older than a day",
        async (path) => {
          const auth = createAuth(unconfigured);
          const { cookie, user } = await addressAccount(auth, CURRENT_EMAIL);
          ageSessions(auth, ONE_DAY_MS + 60_000);

          const response = await auth.request(path, {
            cookie,
            body: { newEmail: NEW_EMAIL, otp: "123456" },
          });

          expect(response.status).toBe(403);
          expect(await response.json()).toMatchObject({ code: "SESSION_NOT_FRESH" });
          expect(auth.sendEmail).not.toHaveBeenCalled();
          expect(user).toMatchObject({ email: CURRENT_EMAIL });
        },
      );

      it("answers an address another account holds as it answers a free one, wrong codes included", async () => {
        const auth = createAuth(unconfigured);
        const holder = await addressAccount(auth, "lukas@wur.nl");
        const taken = await addressAccount(auth, CURRENT_EMAIL);
        const free = await addressAccount(auth, "petra@uu.nl");

        const takenRequest = await auth.request("/email-otp/request-email-change", {
          cookie: taken.cookie,
          body: { newEmail: "Lukas@WUR.nl" },
        });
        expect(auth.sendEmail).not.toHaveBeenCalled();
        const freeRequest = await auth.request("/email-otp/request-email-change", {
          cookie: free.cookie,
          body: { newEmail: NEW_EMAIL },
        });
        const { otp } = sentCode(auth.sendEmail);
        expect(auth.sendEmail).toHaveBeenCalledTimes(1);

        expect(takenRequest.status).toBe(freeRequest.status);
        expect(await takenRequest.json()).toEqual(await freeRequest.json());

        const answers = { taken: [] as unknown[], free: [] as unknown[] };
        for (let attempt = 0; attempt < 4; attempt++) {
          const takenWrong = await auth.request("/email-otp/change-email", {
            cookie: taken.cookie,
            body: { newEmail: "lukas@wur.nl", otp: wrongCodeFor(otp) },
          });
          const freeWrong = await auth.request("/email-otp/change-email", {
            cookie: free.cookie,
            body: { newEmail: NEW_EMAIL, otp: wrongCodeFor(otp) },
          });
          answers.taken.push([
            takenWrong.status,
            ((await takenWrong.json()) as { code: string }).code,
          ]);
          answers.free.push([
            freeWrong.status,
            ((await freeWrong.json()) as { code: string }).code,
          ]);
        }

        expect(answers.taken).toEqual(answers.free);
        expect(answers.free).toEqual([
          [400, "INVALID_OTP"],
          [400, "INVALID_OTP"],
          [400, "INVALID_OTP"],
          [403, "TOO_MANY_ATTEMPTS"],
        ]);
        expect(taken.user.email).toBe(CURRENT_EMAIL);
        expect(holder.user.email).toBe("lukas@wur.nl");
        expect(free.user.email).toBe("petra@uu.nl");
        expect(auth.sendEmail).toHaveBeenCalledTimes(1);
      });

      it("stores the stand-in code encrypted, under the pair, with nothing sent", async () => {
        const auth = createAuth(unconfigured);
        await addressAccount(auth, "lukas@wur.nl");
        const { cookie } = await addressAccount(auth, CURRENT_EMAIL);
        const codesBefore = auth.tables.verification.length;

        await auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: "lukas@wur.nl" },
        });

        const rows = auth.tables.verification.slice(codesBefore) as Record<string, unknown>[];
        expect(rows).toHaveLength(1);
        expect(rows[0].identifier).toBe(`change-email-otp-${CURRENT_EMAIL}-lukas@wur.nl`);
        expect(rows[0].value).toMatch(/^[0-9a-f]+:0$/);
        const lifetime = (rows[0].expiresAt as Date).getTime() - Date.now();
        expect(lifetime).toBeGreaterThan(290_000);
        expect(lifetime).toBeLessThanOrEqual(300_000);
        expect(auth.sendEmail).not.toHaveBeenCalled();
      });

      it("keys the stand-in by the session the route loaded, though the stored address moves on", async () => {
        const seen: (string | undefined)[] = [];
        const auth = createAuth(unconfigured, [
          beforeOurRequestHook((ctx) => {
            seen.push(ctx.context.session?.user.email);
            const user = (auth.tables.user as Record<string, unknown>[]).find(
              (row) => row.email === CURRENT_EMAIL,
            );
            if (user) user.email = "moved.meanwhile@knust.edu.gh";
          }),
        ]);
        await addressAccount(auth, "lukas@wur.nl");
        const { cookie } = await addressAccount(auth, CURRENT_EMAIL);
        const codesBefore = auth.tables.verification.length;

        const requested = await auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: "lukas@wur.nl" },
        });

        expect(requested.status).toBe(200);
        expect(seen).toEqual([CURRENT_EMAIL]);
        const rows = auth.tables.verification.slice(codesBefore) as Record<string, unknown>[];
        expect(rows.map((row) => row.identifier)).toEqual([
          `change-email-otp-${CURRENT_EMAIL}-lukas@wur.nl`,
        ]);
      });

      it("refuses a code issued to another account whose address pair joins the same, as a wrong code", async () => {
        const auth = createAuth(unconfigured);
        const issuedTo = await addressAccount(auth, "a@evil.com");
        const other = await addressAccount(auth, "a@evil.com-foo.org");
        const bystander = await addressAccount(auth, "petra@uu.nl");
        const sharedKey = "change-email-otp-a@evil.com-foo.org-b@outlook.com";

        await auth.request("/email-otp/request-email-change", {
          cookie: issuedTo.cookie,
          body: { newEmail: "foo.org-b@outlook.com" },
        });
        const { otp, email } = sentCode(auth.sendEmail);
        expect(email).toBe("foo.org-b@outlook.com");
        expect(
          (auth.tables.verification as Record<string, unknown>[]).filter(
            (row) => row.identifier === sharedKey,
          ),
        ).toHaveLength(1);

        await auth.request("/email-otp/request-email-change", {
          cookie: bystander.cookie,
          body: { newEmail: NEW_EMAIL },
        });
        const wrong = await auth.request("/email-otp/change-email", {
          cookie: bystander.cookie,
          body: { newEmail: NEW_EMAIL, otp: wrongCodeFor(sentCode(auth.sendEmail).otp) },
        });

        const borrowed = await auth.request("/email-otp/change-email", {
          cookie: other.cookie,
          body: { newEmail: "b@outlook.com", otp },
        });

        expect(borrowed.status).toBe(wrong.status);
        expect(await borrowed.json()).toEqual(await wrong.json());
        expect(other.user.email).toBe("a@evil.com-foo.org");
        const counted = (auth.tables.verification as Record<string, unknown>[]).find(
          (row) => row.identifier === sharedKey,
        );
        expect(counted?.value).toMatch(/:1$/);

        const changed = await auth.request("/email-otp/change-email", {
          cookie: issuedTo.cookie,
          body: { newEmail: "foo.org-b@outlook.com", otp },
        });
        expect(changed.status).toBe(200);
        expect(issuedTo.user.email).toBe("foo.org-b@outlook.com");
      });

      it("answers a code confirmed after its lifetime as expired, alike for a free and a taken address", async () => {
        // One instance each: any code lookup deletes every expired code, so a confirm on one
        // account would sweep the other's code away before it is judged.
        async function confirmLate(newEmail: string, holder: string | null) {
          const auth = createAuth(unconfigured);
          if (holder) await addressAccount(auth, holder);
          const { cookie, user } = await addressAccount(auth, CURRENT_EMAIL);
          await auth.request("/email-otp/request-email-change", { cookie, body: { newEmail } });
          const otp = holder ? "123456" : sentCode(auth.sendEmail).otp;
          for (const row of auth.tables.verification as Record<string, unknown>[]) {
            row.expiresAt = new Date(Date.now() - 1_000);
          }

          const late = await auth.request("/email-otp/change-email", {
            cookie,
            body: { newEmail, otp },
          });

          expect(user.email).toBe(CURRENT_EMAIL);
          return [late.status, (await late.json()) as unknown];
        }

        const free = await confirmLate(NEW_EMAIL, null);
        const taken = await confirmLate("lukas@wur.nl", "lukas@wur.nl");

        expect(free).toEqual([400, { code: "OTP_EXPIRED", message: "OTP expired" }]);
        expect(taken).toEqual(free);
      });

      it("leaves a confirm without a code, or without a session, to the library's own refusal", async () => {
        const auth = createAuth(unconfigured);
        const { cookie, user } = await addressAccount(auth, CURRENT_EMAIL);

        const noCode = await auth.request("/email-otp/change-email", {
          cookie,
          body: { newEmail: NEW_EMAIL },
        });
        const noSession = await auth.request("/email-otp/change-email", {
          body: { newEmail: NEW_EMAIL, otp: "123456" },
        });

        expect(noCode.status).toBe(400);
        expect(noSession.status).toBe(401);
        expect(user.email).toBe(CURRENT_EMAIL);
      });

      it("writes no stand-in when the request itself is refused", async () => {
        const auth = createAuth(unconfigured);
        const { cookie } = await addressAccount(auth, CURRENT_EMAIL);
        const codesBefore = auth.tables.verification.length;

        const same = await auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: CURRENT_EMAIL },
        });

        expect(same.status).toBe(400);
        expect(await same.json()).toMatchObject({ message: "Email is the same" });
        expect(auth.tables.verification).toHaveLength(codesBefore);
        expect(auth.sendEmail).not.toHaveBeenCalled();
      });

      it("takes only the latest code once another is requested", async () => {
        const auth = createAuth(unconfigured);
        const { cookie, user } = await addressAccount(auth, CURRENT_EMAIL);

        await auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: NEW_EMAIL },
        });
        const first = sentCode(auth.sendEmail).otp;
        let latest = first;
        while (latest === first) {
          // The library takes the newest row by its creation time, which a resend a few
          // seconds later always has; here it needs a millisecond of its own.
          await new Promise((resolve) => setTimeout(resolve, 5));
          await auth.request("/email-otp/request-email-change", {
            cookie,
            body: { newEmail: NEW_EMAIL },
          });
          latest = sentCode(auth.sendEmail).otp;
        }

        const earlier = await auth.request("/email-otp/change-email", {
          cookie,
          body: { newEmail: NEW_EMAIL, otp: first },
        });
        expect(earlier.status).toBe(400);
        expect(await earlier.json()).toMatchObject({ code: "INVALID_OTP" });
        expect(user.email).toBe(CURRENT_EMAIL);

        const changed = await auth.request("/email-otp/change-email", {
          cookie,
          body: { newEmail: NEW_EMAIL, otp: latest },
        });
        expect(changed.status).toBe(200);
        expect(user.email).toBe(NEW_EMAIL);
      });

      it("records who each code was issued to, encrypted, for the code's lifetime", async () => {
        const auth = createAuth(unconfigured);
        const { cookie, user } = await addressAccount(auth, CURRENT_EMAIL);
        const codesBefore = auth.tables.verification.length;

        await auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: "Carol@Uni.EDU" },
        });

        const rows = auth.tables.verification.slice(codesBefore) as Record<string, unknown>[];
        const issued = rows.filter(
          (row) => row.identifier === `openjii-change-email-code-${String(user.id)}-${NEW_EMAIL}`,
        );
        expect(issued).toHaveLength(1);
        expect(issued[0].value).not.toContain(sentCode(auth.sendEmail).otp);
        for (const row of rows) {
          const lifetime = (row.expiresAt as Date).getTime() - Date.now();
          expect(lifetime).toBeGreaterThan(290_000);
          expect(lifetime).toBeLessThanOrEqual(300_000);
        }
      });

      it("answers before a slow code email is sent", async () => {
        const auth = createAuth(unconfigured);
        const { cookie } = await addressAccount(auth, CURRENT_EMAIL);
        auth.sendEmail.mockReturnValueOnce(new Promise<void>(() => undefined));

        const answered = auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: NEW_EMAIL },
        });
        const timedOut = new Promise<"timed out">((resolve) =>
          setTimeout(() => resolve("timed out"), 1_000),
        );

        const response = await Promise.race([answered, timedOut]);
        expect(response).not.toBe("timed out");
        expect((response as Response).status).toBe(200);
        expect(auth.sendEmail).toHaveBeenCalledTimes(1);
      });

      it("answers success and logs a code email that failed to send", async () => {
        const auth = createAuth(unconfigured);
        const { cookie } = await addressAccount(auth, CURRENT_EMAIL);
        auth.sendEmail.mockRejectedValueOnce(
          Object.assign(new Error(`rejected ${NEW_EMAIL}`), { code: "ECONNECTION" }),
        );

        const response = await auth.request("/email-otp/request-email-change", {
          cookie,
          body: { newEmail: NEW_EMAIL },
        });
        await vi.waitFor(() =>
          expect(auth.log).toHaveBeenCalledWith("error", SIGN_IN_EMAIL_FAILED_LOG_LINE, {
            type: "change-email",
            code: "ECONNECTION",
          }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true });
        expect(everythingLogged(auth.log)).not.toContain(NEW_EMAIL);
      });
    });

    it("does not let the core change-email route set an address without proof", async () => {
      const auth = createAuth(unconfigured);
      const { cookie, user } = await orcidSignUp(auth);

      const response = await auth.request("/change-email", {
        cookie,
        body: { newEmail: NEW_EMAIL },
      });

      expect(response.status).toBe(400);
      expect(user.email).toBe(ORCID_ID);
    });
  });
});
