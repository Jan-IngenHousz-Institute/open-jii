import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { createSecondaryDatabase, sql } from "@repo/database";

import { startPostHogFlagReceiver } from "../test/posthog-flag-receiver";
import { TestHarness } from "../test/test-harness";
import { MCP_PATH } from "./mcp-availability.middleware";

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
});
