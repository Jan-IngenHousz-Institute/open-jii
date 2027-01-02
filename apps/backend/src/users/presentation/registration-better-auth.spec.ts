import { randomUUID } from "node:crypto";

import type * as AuthServer from "@repo/auth/server";
import { db, eq, users } from "@repo/database";

import { assertSuccess } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import { CreateUserProfileUseCase } from "../application/use-cases/create-user-profile/create-user-profile";

// `src/test/setup.ts` mocks `@repo/auth/server`; this is the instance the backend serves.
const { auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server");

const NAME = "Carol Ndlovu";

function request(path: string, init: { method?: string; cookie?: string; body?: unknown }) {
  const { method = "POST", cookie = "", body } = init;
  return auth.handler(
    new Request(new URL(`${auth.options.basePath}${path}`, auth.options.baseURL), {
      method,
      headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
      body: JSON.stringify(body),
    }),
  );
}

function cookieFrom(response: Response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
}

/** A first sign-in with an email code, which is what creates an account. */
async function createAccount(extra: Record<string, unknown> = {}) {
  // Sign-ins are limited per address, and the count outlives a run.
  const email = `${randomUUID()}@example.com`;
  const otp = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
  const response = await request("/sign-in/email-otp", { body: { email, otp, ...extra } });
  expect(response.status).toBe(200);
  const [user] = await db.select().from(users).where(eq(users.email, email));
  return { userId: user.id, cookie: cookieFrom(response) };
}

async function storedUser(userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  return user;
}

describe("only saving a profile completes a registration", () => {
  const testApp = TestHarness.App;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function saveProfile(userId: string) {
    const saved = await testApp.module.get(CreateUserProfileUseCase).execute(
      {
        firstName: "Carol",
        lastName: "Ndlovu",
        acceptedTerms: true,
        termsVersion: "master:terms1:en-US:2026-03-01T09:00:00.000Z",
      },
      userId,
    );
    assertSuccess(saved);
  }

  it("refuses an account update that sets the field, and names it", async () => {
    const { userId, cookie } = await createAccount();

    const response = await request("/update-user", {
      cookie,
      body: { name: NAME, registered: true },
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ message: "registered is not allowed to be set" });
    expect(await storedUser(userId)).toMatchObject({ name: "", registered: false });
  });

  it("leaves a registered account registered when an update sends false", async () => {
    const { userId, cookie } = await createAccount();
    await saveProfile(userId);

    await request("/update-user", { cookie, body: { name: NAME, registered: false } });

    expect(await storedUser(userId)).toMatchObject({ name: NAME, registered: true });
  });

  it("creates an unregistered account whatever the first sign-in sends", async () => {
    const { userId } = await createAccount({ registered: true });

    expect(await storedUser(userId)).toMatchObject({ registered: false });
  });

  it("still changes a name", async () => {
    const { userId, cookie } = await createAccount();

    const response = await request("/update-user", { cookie, body: { name: NAME } });

    expect(response.status).toBe(200);
    expect(await storedUser(userId)).toMatchObject({ name: NAME, registered: false });
  });

  it("shows a saved profile's registration in a session read past the cookie cache", async () => {
    const { userId, cookie } = await createAccount();
    await saveProfile(userId);

    const cached = await request("/get-session", { method: "GET", cookie });
    expect(await cached.json()).toMatchObject({ user: { registered: false } });

    const fresh = await request("/get-session?disableCookieCache=true", { method: "GET", cookie });
    const session: unknown = await fresh.json();
    expect(session).toMatchObject({ user: { registered: true } });
    expect(session).not.toHaveProperty("user.termsAcceptedAt");
    expect(session).not.toHaveProperty("user.termsVersion");
    // The first cookie of a name wins, as the refreshed one replaces the old one in a browser.
    const refreshedCookie = `${cookieFrom(fresh)}; ${cookie}`;
    const next = await request("/get-session", { method: "GET", cookie: refreshedCookie });
    expect(await next.json()).toMatchObject({ user: { registered: true } });
  });
});
