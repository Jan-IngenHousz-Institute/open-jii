import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpRegistry } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { eq, jwks } from "@repo/database";
import { checkToolRegistry } from "@repo/mcp/check-tool-registry";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { assertSuccess } from "../common/utils/fp-utils";
import { startPostHogFlagReceiver } from "../test/posthog-flag-receiver";
import { TestHarness } from "../test/test-harness";
import { DeleteUserUseCase } from "../users/application/use-cases/delete-user/delete-user";
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from "./mcp-availability.middleware";

const app = TestHarness.App;
const resourceMetadataPath = `${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`;

let auth: typeof AuthServer.auth;
let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;

beforeAll(async () => {
  ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
  postHog = await startPostHogFlagReceiver(FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS, () => true);
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubEnv("POSTHOG_HOST", postHog.origin);
  await app.setup({ useProductionBodyParser: true });
});

beforeEach(async () => {
  await app.beforeEach();
  app.sessionLookup.mockClear();
});

afterAll(async () => {
  await app.teardown();
  vi.unstubAllEnvs();
  await postHog.close();
});

async function tokenFor(sub: string, extra: Record<string, unknown> = {}) {
  const { token } = await auth.api.signJWT({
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

function expectRs256(token: string) {
  const [header] = token.split(".");
  expect(JSON.parse(Buffer.from(header, "base64url").toString("utf8"))).toMatchObject({
    alg: "RS256",
  });
}

async function expectChallenge(request: ReturnType<typeof listTools>) {
  const response = await request.expect(401);
  const challenge = response.get("WWW-Authenticate");
  expect(challenge).toMatch(/^Bearer /);
  expect(challenge).toContain(`resource_metadata="${new URL(resourceMetadataPath, mcpResource)}"`);
  expect(challenge).toContain(`scope="${MCP_SCOPES.read}"`);
  expect(app.sessionLookup).not.toHaveBeenCalled();
  return response;
}

describe("MCP HTTP endpoint", () => {
  it("publishes only the read scope at both resource discovery addresses", async () => {
    for (const path of [resourceMetadataPath, MCP_RESOURCE_METADATA_PATH]) {
      const response = await app.get(path).expect(200).expect("Cache-Control", "no-store");
      expect(response.body).toMatchObject({
        resource: mcpResource,
        authorization_servers: [mcpIssuer],
        scopes_supported: [MCP_SCOPES.read],
      });
    }
  });

  it.each(["2025-11-25", "2026-07-28"])(
    "authenticates %s requests before reading the MCP body",
    async (revision) => {
      const headers = {
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": revision,
        "MCP-Method": "tools/list",
      };
      const rejected = () => app.post(MCP_PATH).set(headers).type("application/json");
      const body = `${" ".repeat(4 * 1024 * 1024 - 1)}{}`;
      const missing = await expectChallenge(rejected().send(body));
      expect(missing.body).toEqual({ error: "invalid_token", error_description: "Invalid token" });
      expect(missing.get("WWW-Authenticate")).toBe(
        'Bearer error="invalid_token", error_description="Invalid token", ' +
          `scope="${MCP_SCOPES.read}", resource_metadata="${new URL(resourceMetadataPath, mcpResource)}"`,
      );

      const invalid = await expectChallenge(
        rejected().set("Authorization", "Bearer invalid").send("{"),
      );
      expect(invalid.text).toBe(missing.text);
      expect(invalid.get("WWW-Authenticate")).toBe(missing.get("WWW-Authenticate"));

      const noScope = await tokenFor(crypto.randomUUID(), { scope: "openid" });
      await rejected()
        .set("Authorization", `Bearer ${noScope}`)
        .send(body)
        .expect(403)
        .expect("WWW-Authenticate", /error="insufficient_scope"/);

      const token = await tokenFor(crypto.randomUUID());
      await rejected().set("Authorization", `Bearer ${token}`).send(body).expect(413);

      const url = new URL(MCP_PATH, await app.application.getUrl());
      await new Promise<void>((resolve, reject) => {
        const pending = request(
          url,
          {
            method: "POST",
            headers: {
              ...headers,
              "Content-Type": "application/json",
              "Content-Length": body.length,
            },
            signal: AbortSignal.timeout(2_000),
            agent: false,
          },
          (response) => {
            response.resume();
            if (response.statusCode !== 401) {
              reject(new Error(`Expected 401 without a body, got ${response.statusCode}`));
              return;
            }
            resolve();
          },
        );
        pending.on("error", reject);
        pending.flushHeaders();
      });
    },
  );

  it("keeps the REST JSON parser and limit", async () => {
    const body = `${" ".repeat(10 * 1024 * 1024 - 2)}{}`;
    const post = () => app.post("/api/v1/experiments").type("application/json");
    await post().send("{").expect(400);
    await post().send(body).expect(401);
    await post().send(`${body} `).expect(413);
  });

  it("allows a query on the exact MCP path and refuses route aliases", async () => {
    const token = await tokenFor(crypto.randomUUID());
    const authorization = `Bearer ${token}`;
    await listTools("/mcp?x=1").set("Authorization", authorization).expect(200);
    await listTools("/MCP").set("Authorization", authorization).expect(404);
    await listTools("/mcp/").set("Authorization", authorization).expect(404);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("accepts an RS256 access token for this resource", async () => {
    const token = await tokenFor(crypto.randomUUID());
    expectRs256(token);
    await listTools().set("Authorization", `Bearer ${token}`).expect(200);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it.each(["Bearer", "bearer", "BEARER"])("accepts a single %s credential", async (scheme) => {
    const token = await tokenFor(crypto.randomUUID());
    await listTools().set("Authorization", `${scheme} ${token}`).expect(200);
    expect(app.sessionLookup).not.toHaveBeenCalled();
  });

  it("returns the same response for every unusable credential", async () => {
    const token = await tokenFor(crypto.randomUUID());
    expectRs256(token);
    const [header, payload, signature] = token.split(".");
    const tampered = `${header}.${payload}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
    const missing = await expectChallenge(listTools());
    const requests = [
      listTools().set("Authorization", `Bearer ${token} extra`),
      listTools().set("Authorization", `Bearer  ${token}`),
      listTools().set("Authorization", `Bearer\t${token}`),
      listTools().set("Authorization", `Basic ${token}`),
      listTools().set("Authorization", "Bearer "),
      listTools().set("Authorization", `Bearer ${token}, Bearer ${token}`),
      listTools().set({ Authorization: [`Bearer ${token}`, `Bearer ${token}`] }),
      listTools().set("Cookie", "better-auth.session_token=web-session"),
      listTools().set("x-api-key", "jii_test"),
      listTools().set("Authorization", `Bearer ${tampered}`),
    ];
    for (const claims of [
      { exp: 1 },
      { aud: "https://example.com/other" },
      { iss: "https://example.com/other" },
      { sub: undefined },
      { sub: "" },
      { azp: "" },
      { cnf: { jkt: Buffer.alloc(32, 1).toString("base64url") } },
    ]) {
      requests.push(
        listTools().set("Authorization", `Bearer ${await tokenFor(crypto.randomUUID(), claims)}`),
      );
    }

    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const kid = crypto.randomUUID();
    await app.database.insert(jwks).values({
      id: kid,
      alg: "EdDSA",
      crv: "Ed25519",
      publicKey: JSON.stringify(publicKey.export({ format: "jwk" })),
      privateKey: "",
      createdAt: new Date(0),
    });
    try {
      const published = await auth.api.getJwks();
      expect(published.keys.some((key) => key.kid === kid && key.alg === "EdDSA")).toBe(true);
      const alternateHeader = Buffer.from(JSON.stringify({ alg: "EdDSA", kid })).toString(
        "base64url",
      );
      const signingInput = `${alternateHeader}.${payload}`;
      const alternateSignature = sign(null, Buffer.from(signingInput), privateKey).toString(
        "base64url",
      );
      requests.push(
        listTools().set("Authorization", `Bearer ${signingInput}.${alternateSignature}`),
      );

      for (const request of requests) {
        await request
          .expect(401, missing.text)
          .expect("WWW-Authenticate", missing.get("WWW-Authenticate") ?? "");
      }
    } finally {
      await app.database.delete(jwks).where(eq(jwks.id, kid));
    }
    expect(app.sessionLookup).not.toHaveBeenCalled();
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
  const tool = { name: TOOL_REGISTRY.who_am_i.name, arguments: {} };

  async function expectRefusedAccount(token: string) {
    const client = await connectMcpClient(app.application, { token });
    try {
      const result = await client.callTool(tool);
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        {
          type: "text",
          text: "This tool needs an active openJII account.",
        },
      ]);
    } finally {
      await client.close();
    }
  }

  it("refuses a token for an account that never existed", async () => {
    await expectRefusedAccount(await tokenFor(crypto.randomUUID()));
  });

  it("refuses a token issued before the account was closed", async () => {
    const userId = await app.createTestUser();
    await app.personalOrganizationId(userId);
    const token = await tokenFor(userId);

    assertSuccess(await app.module.get(DeleteUserUseCase).execute(userId));

    await expectRefusedAccount(token);
  });

  it("returns an empty organization list for a caller without a profile or memberships", async () => {
    const user = { name: "New Researcher", email: "new@example.com" };
    const id = await app.createTestUser({ ...user, createProfile: false });
    const client = await connectMcpClient(app.application, { token: await tokenFor(id) });
    try {
      const result = await client.callTool(tool);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({ user: { id, ...user }, organizations: [] });
    } finally {
      await client.close();
    }
  });

  it("returns only the personal account fields named in the read permission", async () => {
    const locale = new URL("../../../../packages/i18n/locales/en-US/common.json", import.meta.url);
    const {
      auth: {
        consent: { read },
      },
    } = z
      .object({ auth: z.object({ consent: z.object({ read: z.string() }) }) })
      .parse(JSON.parse(readFileSync(locale, "utf8")));

    const name = "Consent Researcher";
    const email = "consent-reader@example.com";
    const id = await app.createTestUser({ name, email });
    const client = await connectMcpClient(app.application, {
      token: await tokenFor(id, { scope: MCP_SCOPES.read }),
    });
    try {
      const result = await client.callTool(tool);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({ user: { id, name, email }, organizations: [] });
      expect(read).toMatch(/\bname\b/);
      expect(read).toMatch(/\bemail address\b/);
    } finally {
      await client.close();
    }
  });

  it("uses the token's account when the request also has another researcher's session cookie", async () => {
    const email = "browser-session@example.com";
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
    if (!otp) throw new Error("No sign-in code was stored");
    const { headers } = await auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    const cookie = headers
      .getSetCookie()
      .map((entry) => entry.split(";", 1)[0])
      .join("; ");
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toMatchObject({
      user: { email },
    });

    const researcher = { name: "Token Researcher", email: "token@example.com" };
    const id = await app.createTestUser(researcher);
    const token = await tokenFor(id);
    const client = new Client({ name: "mcp-spec", version: "1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(MCP_PATH, await app.application.getUrl()), {
          requestInit: { headers: { Authorization: `Bearer ${token}`, Cookie: cookie } },
        }),
      );
      const result = await client.callTool(tool);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({ user: { id, ...researcher }, organizations: [] });
      expect(app.sessionLookup).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it.each(["modern", "legacy"] as const)(
    "matches the registry and returns the signed-in researcher over the %s protocol",
    async (era) => {
      const user = { name: "MCP Researcher", email: "researcher@example.com" };
      const userId = await app.createTestUser(user);
      const organization = { name: "Phenotyping Lab", role: "member" } as const;
      const organizationId = await app.createOrganization(organization.name);
      await app.addOrganizationMember(organizationId, userId, organization.role);
      await app.createTestUser({ email: "someone-else@example.com" });
      const client = await connectMcpClient(app.application, {
        token: await tokenFor(userId),
        era,
      });

      try {
        const scopes = new Map(
          app.module.get(McpRegistry).tools.map(({ name, options }) => [name, options.scopes]),
        );
        const tools = (await client.listTools()).tools.map((served) => ({
          ...served,
          scopes: scopes.get(served.name),
        }));
        expect(checkToolRegistry(Object.values(TOOL_REGISTRY), tools)).toEqual({
          missingEntries: [],
          missingTools: [],
          differences: [],
          duplicateServedNames: [],
        });
        const result = await client.callTool(tool);
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual({
          user: { id: userId, ...user },
          organizations: [{ id: organizationId, ...organization }],
        });
        expect(app.sessionLookup).not.toHaveBeenCalled();
      } finally {
        await client.close();
      }
    },
  );
});
