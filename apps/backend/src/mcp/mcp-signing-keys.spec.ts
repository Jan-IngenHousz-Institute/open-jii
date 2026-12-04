import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { sql } from "@repo/database";

import { startPostHogFlagReceiver } from "../test/posthog-flag-receiver";
import { TestHarness } from "../test/test-harness";
import { MCP_PATH } from "./mcp-availability.middleware";

describe("MCP signing keys", () => {
  const app = TestHarness.App;
  let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;

  beforeAll(async () => {
    postHog = await startPostHogFlagReceiver(() => ({
      [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
    }));
    vi.stubEnv("POSTHOG_KEY", "phc_test");
    vi.stubEnv("POSTHOG_HOST", postHog.origin);
    await app.setup({ useProductionBodyParser: true });
  });

  afterAll(async () => {
    await app.teardown();
    vi.unstubAllEnvs();
    await postHog.close();
  });

  it("reports a signing key outage until the key set can be refreshed", async () => {
    const { auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server");
    const issueToken = async () => {
      const { token } = await auth.api.signJWT({
        body: {
          payload: {
            sub: crypto.randomUUID(),
            iss: mcpIssuer,
            aud: mcpResource,
            exp: Math.floor(Date.now() / 1000) + 120,
            azp: "mcp-spec-client",
            scope: MCP_SCOPES.read,
          },
        },
      });
      return token;
    };
    const listTools = (token: string) =>
      app
        .post(MCP_PATH)
        .set("Authorization", `Bearer ${token}`)
        .set("Accept", "application/json, text/event-stream")
        .set("MCP-Protocol-Version", "2025-11-25")
        .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const original = await issueToken();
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
        await app.database.execute(sql`ALTER TABLE public.jwks RENAME TO ${unavailable}`);
        const outage = await listTools(rotated)
          .expect(500)
          .expect("Content-Type", /application\/json/);
        expect(outage.get("WWW-Authenticate")).toBeUndefined();
        expect(outage.body).toEqual({
          error: "server_error",
          error_description: "Internal Server Error",
        });

        await app.database.execute(sql`ALTER TABLE public.${unavailable} RENAME TO jwks`);
        vi.setSystemTime(Date.now() + 29_999);
        const coolingDown = await listTools(rotated).expect(500, outage.text);
        expect(coolingDown.get("WWW-Authenticate")).toBeUndefined();

        vi.setSystemTime(Date.now() + 2);
        await listTools(rotated).expect(200);
      } finally {
        await app.database.transaction(async (tx) => {
          await tx.execute(sql`DROP TABLE IF EXISTS public.${unavailable}`);
          await tx.execute(sql`DROP TABLE IF EXISTS public.jwks`);
          await tx.execute(sql`ALTER TABLE ${fixture}.jwks SET SCHEMA public`);
          await tx.execute(sql`DROP SCHEMA ${fixture}`);
        });
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
