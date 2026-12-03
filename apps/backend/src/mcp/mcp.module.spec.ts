import { connectMcpClient } from "@nestjs/mcp/testing";

import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { checkToolRegistry } from "@repo/mcp/check-tool-registry";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import type { MockAnalyticsAdapter } from "../test/test-harness";
import { TestHarness } from "../test/test-harness";
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from "./mcp-availability.middleware";

const app = TestHarness.App;
const resourceMetadataPath = `${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`;

let signJWT: typeof AuthServer.auth.api.signJWT;
let flags: MockAnalyticsAdapter;

beforeAll(async () => {
  ({ signJWT } = (await vi.importActual<typeof AuthServer>("@repo/auth/server")).auth.api);
  await app.setup({ mock: { AnalyticsAdapter: true } });
  flags = app.module.get<MockAnalyticsAdapter>(AnalyticsAdapter);
});

beforeEach(async () => {
  await app.beforeEach();
  app.sessionLookup.mockClear();
  flags.setFlag(FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS, true);
});

afterAll(async () => {
  await app.teardown();
});

async function tokenFor(sub: string, extra: Record<string, unknown> = {}) {
  const { token } = await signJWT({
    body: {
      payload: {
        sub,
        iss: mcpIssuer,
        aud: mcpResource,
        exp: Math.floor(Date.now() / 1000) + 60,
        azp: "mcp-spec-client",
        scope: MCP_SCOPES.read,
        ...extra,
      },
    },
  });
  return token;
}

function listTools(path = MCP_PATH) {
  return app
    .post(path)
    .set("Accept", "application/json, text/event-stream")
    .set("MCP-Protocol-Version", "2025-11-25")
    .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
}

async function expectChallenge(request: ReturnType<typeof listTools>) {
  const response = await request.expect(401);
  const challenge = response.get("WWW-Authenticate");
  expect(challenge).toMatch(/^Bearer /);
  expect(challenge).toContain(`resource_metadata="${new URL(resourceMetadataPath, mcpResource)}"`);
  expect(challenge).toContain(`scope="${MCP_SCOPES.read}"`);
  expect(app.sessionLookup).not.toHaveBeenCalled();
}

describe("MCP HTTP endpoint", () => {
  it("publishes only the read scope at both resource discovery addresses", async () => {
    for (const path of [resourceMetadataPath, MCP_RESOURCE_METADATA_PATH]) {
      const response = await app.get(path).expect(200);
      expect(response.body).toMatchObject({
        resource: mcpResource,
        authorization_servers: [mcpIssuer],
        scopes_supported: [MCP_SCOPES.read],
      });
    }
  });

  it("allows a query on the exact MCP path and refuses route aliases", async () => {
    const token = await tokenFor(crypto.randomUUID());
    const authorization = `Bearer ${token}`;
    await listTools("/mcp?x=1").set("Authorization", authorization).expect(200);
    await listTools("/MCP").set("Authorization", authorization).expect(404);
    await listTools("/mcp/").set("Authorization", authorization).expect(404);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("refuses the endpoint and hides resource metadata when the flag is off", async () => {
    flags.reset();
    const token = await tokenFor(crypto.randomUUID());

    await listTools()
      .set("Authorization", `Bearer ${token}`)
      .expect(403, "External agent access is currently disabled")
      .expect("Content-Type", /text\/plain/)
      .expect("Cache-Control", "no-store");
    await app.get(resourceMetadataPath).expect(404);
    await app.get(MCP_RESOURCE_METADATA_PATH).expect(404);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("challenges a request without a token", async () => {
    await expectChallenge(listTools());
  });

  it.each(["Bearer", "bearer", "BEARER"])("accepts a single %s credential", async (scheme) => {
    const token = await tokenFor(crypto.randomUUID());
    await listTools().set("Authorization", `${scheme} ${token}`).expect(200);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("uses the same challenge for malformed and missing credentials", async () => {
    const token = await tokenFor(crypto.randomUUID());
    const missing = await listTools().expect(401);
    for (const header of [`Bearer ${token} extra`, `Bearer  ${token}`, "Bearer "]) {
      await listTools()
        .set("Authorization", header)
        .expect(401, missing.text)
        .expect("WWW-Authenticate", missing.get("WWW-Authenticate") ?? "");
    }

    await listTools()
      .set({ Authorization: [`Bearer ${token}`, `Bearer ${token}`] })
      .expect(401, missing.text)
      .expect("WWW-Authenticate", missing.get("WWW-Authenticate") ?? "");
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("challenges a request with only a web session cookie", async () => {
    await expectChallenge(listTools().set("Cookie", "better-auth.session_token=web-session"));
  });

  it("challenges a request with only an API key", async () => {
    await expectChallenge(listTools().set("x-api-key", "jii_test"));
  });

  it.each([
    ["expired", { exp: 1 }],
    ["another audience", { aud: "https://example.com/other" }],
    ["another issuer", { iss: "https://example.com/other" }],
    ["no researcher", { sub: "" }],
    ["no client", { azp: "" }],
  ])("challenges a signed token with %s", async (_case, claims) => {
    const token = await tokenFor(crypto.randomUUID(), claims);
    await expectChallenge(listTools().set("Authorization", `Bearer ${token}`));
  });

  it("challenges a token with a tampered signature", async () => {
    const token = await tokenFor(crypto.randomUUID());
    const [header, payload, signature] = token.split(".");
    const tampered = `${header}.${payload}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
    await expectChallenge(listTools().set("Authorization", `Bearer ${tampered}`));
  });

  it("challenges a verified token without read scope with a 403", async () => {
    const token = await tokenFor(crypto.randomUUID(), { scope: "openid" });
    await listTools()
      .set("Authorization", `Bearer ${token}`)
      .expect(403)
      .expect("WWW-Authenticate", /error="insufficient_scope"/);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });
});

describe("openJII tools", () => {
  it("returns the account refusal to the caller when their account is gone", async () => {
    const userId = crypto.randomUUID();
    const client = await connectMcpClient(app.application, { token: await tokenFor(userId) });
    try {
      const result = await client.callTool({ name: TOOL_REGISTRY.who_am_i.name, arguments: {} });
      expect(result.isError).toBe(true);
      expect(result.content).toContainEqual({
        type: "text",
        text: `User with ID ${userId} not found`,
      });
    } finally {
      await client.close();
    }
  });

  it.each(["modern", "legacy"] as const)(
    "matches the registry and returns the signed-in researcher over the %s protocol",
    async (era) => {
      const userId = await app.createTestUser({ email: "researcher@example.com" });
      const personalWorkspaceId = await app.personalOrganizationId(userId);
      await app.createTestUser({ email: "someone-else@example.com" });
      const client = await connectMcpClient(app.application, {
        token: await tokenFor(userId),
        era,
      });

      try {
        expect(
          checkToolRegistry(Object.values(TOOL_REGISTRY), (await client.listTools()).tools),
        ).toEqual({
          missingEntries: [],
          missingTools: [],
          differences: [],
          duplicateServedNames: [],
        });
        const result = await client.callTool({ name: TOOL_REGISTRY.who_am_i.name, arguments: {} });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toMatchObject({
          user: { id: userId, email: "researcher@example.com" },
          organizations: [{ id: personalWorkspaceId, isPersonal: true, role: "owner" }],
        });
        expect(app.sessionLookup).not.toHaveBeenCalled();
      } finally {
        await client.close();
      }
    },
  );
});
