import { setImmediate } from "node:timers/promises";

import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { createSecondaryDatabase, jwks, sql } from "@repo/database";

import { startPostHogFlagReceiver } from "../../../../../test/posthog-flag-receiver";
import { TestHarness } from "../../../../../test/test-harness";
import { BetterAuthTokenVerifier } from "./better-auth-token.verifier";
import { MCP_PATH } from "./mcp-routes";

describe("MCP signing keys", () => {
  const app = TestHarness.App;
  let auth: typeof AuthServer.auth;
  let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;

  beforeAll(async () => {
    ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
    postHog = await startPostHogFlagReceiver(() => ({
      [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
    }));
    vi.stubEnv("POSTHOG_KEY", "phc_test");
    vi.stubEnv("POSTHOG_HOST", postHog.origin);
  });

  beforeEach(async () => {
    await app.setup({ useProductionBodyParser: true });
  });

  afterEach(async () => {
    await app.teardown();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await postHog.close();
  });

  async function issueToken(overrides: Record<string, unknown> = {}) {
    const { token } = await auth.api.signJWT({
      body: {
        payload: {
          sub: crypto.randomUUID(),
          iss: mcpIssuer,
          aud: mcpResource,
          exp: Math.floor(Date.now() / 1000) + 120,
          azp: "mcp-spec-client",
          scope: MCP_SCOPES.read,
          ...overrides,
        },
      },
    });
    return token;
  }

  it("only forwards a well-formed consent ID from a verified token", async () => {
    const verifier = new BetterAuthTokenVerifier();
    const grantId = crypto.randomUUID();
    const missing = await issueToken({ openjii_grant_id: grantId });
    expect((await verifier.verifyAccessToken(missing))?.extra?.grantId).toBeUndefined();
    const signed = await issueToken({ openjii_grant_id: grantId, openjii_grant_version: 1 });
    expect((await verifier.verifyAccessToken(signed))?.extra?.grantId).toBe(grantId);
    const invalid = await issueToken({ openjii_grant_id: "unknown" });
    expect((await verifier.verifyAccessToken(invalid))?.extra?.grantId).toBeUndefined();
  });

  function listTools(token?: string) {
    const request = app
      .post(MCP_PATH)
      .set("Accept", "application/json, text/event-stream")
      .set("MCP-Protocol-Version", "2025-11-25")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    return token ? request.set("Authorization", `Bearer ${token}`) : request;
  }

  async function expectOutage(token: string) {
    const response = await listTools(token)
      .expect(500)
      .expect("Content-Type", /application\/json/);
    expect(response.get("WWW-Authenticate")).toBeUndefined();
    expect(response.body).toEqual({
      error: "server_error",
      error_description: "Internal Server Error",
    });
  }

  async function withRotatedKey(
    original: string,
    run: (rotated: string, unavailable: ReturnType<typeof sql.identifier>) => Promise<void>,
  ) {
    await listTools(original).expect(200);

    const tag = crypto.randomUUID().replaceAll("-", "");
    const fixture = sql.identifier(`mcp_keys_${tag}`);
    const unavailable = sql.identifier(`jwks_unavailable_${tag}`);
    await app.database.transaction(async (tx) => {
      await tx.execute(sql`CREATE SCHEMA ${fixture}`);
      await tx.execute(sql`ALTER TABLE public.jwks SET SCHEMA ${fixture}`);
      await tx.execute(sql`CREATE TABLE public.jwks (LIKE ${fixture}.jwks INCLUDING ALL)`);
    });

    try {
      const rotated = await issueToken();
      expect(rotated.split(".")[0]).not.toBe(original.split(".")[0]);
      await run(rotated, unavailable);
    } finally {
      await app.database.transaction(async (tx) => {
        await tx.execute(sql`DROP TABLE IF EXISTS public.${unavailable}`);
        await tx.execute(sql`DROP TABLE IF EXISTS public.jwks`);
        await tx.execute(sql`ALTER TABLE ${fixture}.jwks SET SCHEMA public`);
        await tx.execute(sql`DROP SCHEMA ${fixture}`);
      });
    }
  }

  it("keeps refusals on loaded keys while an unavailable key waits for a retry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const original = await issueToken();
      const expired = await issueToken({ exp: 1 });
      const wrongIssuer = await issueToken({ iss: "https://issuer.example" });
      const wrongAudience = await issueToken({ aud: "https://resource.example" });
      const [header, payload, signature] = original.split(".");
      const tampered = `${header}.${payload}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
      const missing = await listTools().expect(401);
      const challenge = missing.get("WWW-Authenticate") ?? "";
      expect(challenge).toMatch(/^Bearer /);

      await withRotatedKey(original, async (rotated, unavailable) => {
        await app.database.execute(sql`ALTER TABLE public.jwks RENAME TO ${unavailable}`);
        await expectOutage(rotated);

        await app.database.execute(sql`ALTER TABLE public.${unavailable} RENAME TO jwks`);
        vi.setSystemTime(Date.now() + 29_999);
        for (const token of [expired, tampered, wrongIssuer, wrongAudience, "bad.jwt.parts"]) {
          await listTools(token).expect(401, missing.text).expect("WWW-Authenticate", challenge);
        }
        await listTools(original).expect(200);
        await expectOutage(rotated);

        vi.setSystemTime(Date.now() + 2);
        await listTools(rotated).expect(200);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a timed out signing key read and accepts the token after the read completes", async () => {
    await withRotatedKey(await issueToken(), async (rotated) => {
      const blocker = createSecondaryDatabase();
      let release!: () => void;
      let acquired!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const held = new Promise<void>((resolve) => {
        acquired = resolve;
      });
      const holding = blocker.database.transaction(async (tx) => {
        await tx.execute(sql`LOCK TABLE public.jwks IN ACCESS EXCLUSIVE MODE`);
        acquired();
        await released;
      });

      try {
        await Promise.race([held, holding]);
        await expectOutage(rotated);
        await expectOutage(rotated);
      } finally {
        release();
        try {
          await holding;
        } finally {
          await blocker.close();
        }
      }

      await expect.poll(async () => (await listTools(rotated)).status).toBe(200);
    });
  }, 15_000);

  it.each([
    { cachedRead: "late intermediate", loadNewer: false },
    { cachedRead: "newer successful", loadNewer: true },
  ])(
    "keeps a newer outage and the $cachedRead key set",
    async ({ loadNewer }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      let release!: () => void;
      let acquired!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      const held = new Promise<void>((resolve) => {
        acquired = resolve;
      });
      let holdNextRead = false;
      const verifier = new BetterAuthTokenVerifier(async () => {
        const keys = await auth.api.getJwks();
        if (holdNextRead) {
          holdNextRead = false;
          acquired();
          await released;
        }
        return keys;
      });

      try {
        const original = await issueToken();
        expect(await verifier.verifyAccessToken(original)).not.toBeNull();
        await withRotatedKey(original, async (intermediate, unavailable) => {
          let cached = { valid: intermediate, expired: await issueToken({ exp: 1 }) };
          holdNextRead = true;
          const older = expect(verifier.verifyAccessToken(intermediate)).rejects.toThrow(
            "Could not load MCP signing keys",
          );
          await held;
          await older;

          vi.setSystemTime(Date.now() + 30_001);
          if (loadNewer) {
            await app.database.delete(jwks);
            cached = { valid: await issueToken(), expired: await issueToken({ exp: 1 }) };
            await expect(verifier.verifyAccessToken(cached.valid)).resolves.not.toBeNull();
            vi.setSystemTime(Date.now() + 30_001);
          }

          await app.database.delete(jwks);
          const current = await issueToken();
          await app.database.execute(sql`ALTER TABLE public.jwks RENAME TO ${unavailable}`);
          const outage = await verifier.verifyAccessToken(current).catch((error: unknown) => error);
          expect(outage).toMatchObject({ message: "Could not load MCP signing keys" });

          await app.database.execute(sql`ALTER TABLE public.${unavailable} RENAME TO jwks`);
          release();
          await setImmediate();
          await expect(verifier.verifyAccessToken(cached.valid)).resolves.not.toBeNull();
          await expect(verifier.verifyAccessToken(cached.expired)).resolves.toBeNull();
          await expect(verifier.verifyAccessToken(current)).rejects.toBe(outage);
        });
      } finally {
        release();
        vi.useRealTimers();
      }
    },
    15_000,
  );
});
