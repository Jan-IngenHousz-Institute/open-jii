import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { ConfigService } from "@nestjs/config";
import { McpRegistry } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { experimentContract } from "@repo/api/domains/experiment/experiment.contract";
import { iotContract } from "@repo/api/domains/iot/iot.contract";
import { protocolContract } from "@repo/api/domains/protocol/protocol.contract";
import type { SearchResultType } from "@repo/api/domains/search/search.schema";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { eq, experimentDashboards, experimentVisualizations, jwks } from "@repo/database";
import { checkToolRegistry } from "@repo/mcp/check-tool-registry";
import { TOOL_NAMES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";
import type { ToolName } from "@repo/mcp/tool-registry";

import { assertSuccess } from "../common/utils/fp-utils";
import { GlobalSearchUseCase } from "../search/application/use-cases/global-search/global-search";
import { startPostHogFlagReceiver } from "../test/posthog-flag-receiver";
import { TestHarness } from "../test/test-harness";
import { DeleteUserUseCase } from "../users/application/use-cases/delete-user/delete-user";
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from "./mcp-availability.middleware";

const app = TestHarness.App;
const resourceMetadataPath = `${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`;

let auth: typeof AuthServer.auth;
let webBaseUrl: string;
let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;
const protocolEras = ["modern", "legacy"] as const;
const calibrationEnabledEmail = "calibrations-enabled@example.com";

beforeAll(async () => {
  ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
  postHog = await startPostHogFlagReceiver(({ distinct_id }) => ({
    [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
    [FEATURE_FLAGS.CALIBRATION]: distinct_id === calibrationEnabledEmail,
  }));
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubEnv("POSTHOG_HOST", postHog.origin);
  await app.setup({ useProductionBodyParser: true });
  webBaseUrl = app.module.get(ConfigService).getOrThrow<string>("email.baseUrl");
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
  expect(challenge).not.toMatch(/\bDPoP\b|\balgs\s*=/i);
  expect(challenge).toContain(`resource_metadata="${new URL(resourceMetadataPath, mcpResource)}"`);
  expect(challenge).toContain(`scope="${MCP_SCOPES.read}"`);
  expect(app.sessionLookup).not.toHaveBeenCalled();
  return response;
}

function expectToolRefusal(
  result: { isError?: boolean; content?: unknown; structuredContent?: unknown },
  message: string,
  tool?: string,
) {
  expect(result.isError, tool).toBe(true);
  expect(result.content, tool).toEqual([{ type: "text", text: message }]);
  expect(result.structuredContent, tool).toBeUndefined();
}

describe("MCP HTTP endpoint", () => {
  it("publishes bearer header authentication and only the read scope at both discovery addresses", async () => {
    for (const path of [resourceMetadataPath, MCP_RESOURCE_METADATA_PATH]) {
      const response = await app.get(path).expect(200).expect("Cache-Control", "no-store");
      expect(response.body).toMatchObject({
        resource: mcpResource,
        authorization_servers: [mcpIssuer],
        scopes_supported: [MCP_SCOPES.read],
        bearer_methods_supported: ["header"],
      });
      expect(response.body).not.toHaveProperty("dpop_signing_alg_values_supported");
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

  it.each(["2025-11-25", "2026-07-28"])(
    "refuses an unauthorized %s get_experiment call before the body ends",
    async (revision) => {
      const userId = await app.createTestUser();
      const { experiment } = await app.createExperiment({
        name: "Public trial",
        userId,
        visibility: "public",
      });
      const name = TOOL_REGISTRY.get_experiment.name;
      const body = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: { id: experiment.id } },
      });
      const url = new URL(MCP_PATH, await app.application.getUrl());

      for (const [claims, status, code] of [
        [{ exp: 1 }, 401, "invalid_token"],
        [{ scope: "openid" }, 403, "insufficient_scope"],
      ] as const) {
        const token = await tokenFor(userId, claims);
        const response = await new Promise<IncomingMessage>((resolve, reject) => {
          const pending = request(
            url,
            {
              method: "POST",
              headers: {
                Accept: "application/json, text/event-stream",
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                "Transfer-Encoding": "chunked",
                "MCP-Protocol-Version": revision,
                "MCP-Method": "tools/call",
                "MCP-Name": name,
              },
              signal: AbortSignal.timeout(2_000),
              agent: false,
            },
            resolve,
          );
          pending.once("error", reject);
          // Leave the transfer open so the tool cannot receive a parsed call.
          pending.write(body);
        });
        response.resume();
        expect(response.statusCode).toBe(status);
        expect(response.headers["www-authenticate"]).toContain(`error="${code}"`);
      }
      expect(app.sessionLookup).not.toHaveBeenCalled();
    },
  );

  it("keeps the REST JSON parser and limit", async () => {
    const body = `${" ".repeat(10 * 1024 * 1024 - 2)}{}`;
    const post = () => app.post("/api/v1/experiments").withoutAuth().type("application/json");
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
      expectToolRefusal(result, "This tool needs an active openJII account.");
    } finally {
      await client.close();
    }
  }

  it("refuses a token for an account that never existed", async () => {
    await expectRefusedAccount(await tokenFor(crypto.randomUUID()));
  });

  it.each(protocolEras)(
    "refuses a closed account at every registered tool over %s",
    async (era) => {
      const userId = await app.createTestUser();
      await app.personalOrganizationId(userId);
      const token = await tokenFor(userId);
      const owner = await app.createTestUser();
      const { experiment } = await app.createExperiment({
        name: "Public experiment for caller verification",
        userId: owner,
        visibility: "public",
      });
      const { experiment: privateExperiment } = await app.createExperiment({
        name: "Private experiment for caller verification",
        userId: owner,
      });
      const samples = {
        who_am_i: {},
        search: { query: "experiment" },
        list_experiments: {},
        get_experiment: { id: experiment.id },
        find_operation: { query: "experiment" },
        call_operation: { name: "experiments.getExperiment", input: { id: experiment.id } },
      } satisfies Record<ToolName, Record<string, unknown>>;

      assertSuccess(await app.module.get(DeleteUserUseCase).execute(userId));

      const resource = new URL(MCP_PATH, await app.application.getUrl());
      const statuses: number[] = [];
      const transport = new StreamableHTTPClientTransport(resource, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
        fetch: async (input, init) => {
          const outgoing = new Request(input, init);
          const isToolCall =
            outgoing.method === "POST" &&
            (await outgoing.clone().text()).includes('"method":"tools/call"');
          const response = await fetch(outgoing);
          if (isToolCall) statuses.push(response.status);
          return response;
        },
      });
      const client = new Client(
        { name: "openjii-closed-account-spec", version: "1.0" },
        { versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" } },
      );
      const expectClosed = async (name: ToolName, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args });
        expectToolRefusal(result, "This tool needs an active openJII account.", name);
      };

      try {
        await client.connect(transport);
        for (const name of TOOL_NAMES) {
          await expectClosed(name, samples[name]);
        }
        for (const id of [privateExperiment.id, crypto.randomUUID(), "invalid"]) {
          await expectClosed(TOOL_REGISTRY.get_experiment.name, { id });
        }
        expect(statuses).toEqual(Array<number>(TOOL_NAMES.length + 3).fill(200));
      } finally {
        await client.close();
      }
    },
  );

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

  it.each(protocolEras)(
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
        expect(
          tools.find(({ name }) => name === TOOL_REGISTRY.get_experiment.name)?.inputSchema,
        ).toMatchObject({
          properties: { id: { type: "string", format: "uuid" } },
          required: ["id"],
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

describe.each(protocolEras)("operation catalogue over %s", (era) => {
  async function cookieFor(email: string) {
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
    if (!otp) throw new Error("No sign-in code was stored");
    const { headers } = await auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    return headers
      .getSetCookie()
      .map((entry) => entry.split(";", 1)[0])
      .join("; ");
  }

  it("uses the same private-resource checks and responses as the REST routes", async () => {
    const ownerEmail = "operation-owner@example.com";
    const otherEmail = "operation-other@example.com";
    const owner = await app.createTestUser({ email: ownerEmail, emailVerified: true });
    const other = await app.createTestUser({ email: otherEmail, emailVerified: true });
    const { experiment } = await app.createExperiment({ name: "Private trial", userId: owner });
    const protocol = await app.createProtocol({
      name: "Private protocol",
      createdBy: owner,
      visibility: "private",
    });
    const device = await app.createIotDevice({ createdBy: owner, visibility: "private" });
    const cases = [
      ["experiments.getExperiment", experimentContract.getExperiment, { id: experiment.id }],
      ["protocols.getProtocol", protocolContract.getProtocol, { id: protocol.id }],
      ["iot.getIotDevice", iotContract.getIotDevice, { deviceId: device.id }],
    ] as const;
    const ownerCookie = await cookieFor(ownerEmail);
    const otherCookie = await cookieFor(otherEmail);
    app.sessionLookup.mockImplementation((options) => auth.api.getSession(options));

    const ownerToken = await tokenFor(owner);
    const ownerMcp = await connectMcpClient(app.application, { token: ownerToken, era });
    const otherMcp = await connectMcpClient(app.application, { token: await tokenFor(other), era });
    try {
      for (const [name, procedure, input] of cases) {
        const path = app.resolveOrpcPath(procedure, input);
        const tool = { name: TOOL_REGISTRY.call_operation.name, arguments: { name, input } };
        const [ownerRead, otherRead, restRead, restDenial] = await Promise.all([
          ownerMcp.callTool(tool),
          otherMcp.callTool(tool),
          app.get(path).set("Cookie", ownerCookie).expect(200),
          app.get(path).set("Cookie", otherCookie).expect(403),
        ]);
        const restBody: unknown = restRead.body;
        expect(ownerRead.isError).not.toBe(true);
        expect(ownerRead.structuredContent).toEqual({ result: restBody });
        const { message } = z.object({ message: z.string() }).parse(restDenial.body);
        expectToolRefusal(otherRead, message, name);

        const clientNote = "example";
        const [toolWithExtra, restWithExtra] = await Promise.all([
          ownerMcp.callTool({ ...tool, arguments: { name, input: { ...input, clientNote } } }),
          app.get(path).query({ clientNote }).set("Cookie", ownerCookie).expect(200),
        ]);
        expect(restWithExtra.body).toEqual(restBody);
        expect(toolWithExtra.isError).not.toBe(true);
        expect(toolWithExtra.structuredContent).toEqual({ result: restBody });

        const bearerOnly = () => app.get(path).set("Authorization", `Bearer ${ownerToken}`);
        await bearerOnly().expect(401);
        await bearerOnly().set("x-openjii-operation-dispatch", owner).expect(401);
      }
    } finally {
      await ownerMcp.close();
      await otherMcp.close();
      app.afterEach();
    }
  });

  it("finds operations with contract schemas and refuses unlisted operations or invalid input", async () => {
    const user = await app.createTestUser();
    const client = await connectMcpClient(app.application, { token: await tokenFor(user), era });
    try {
      const find = (query: string) =>
        client.callTool({ name: TOOL_REGISTRY.find_operation.name, arguments: { query } });
      const read = await find("registered device");
      const { inputSchema } = iotContract.getIotDevice["~orpc"];
      if (!inputSchema) throw new Error("Missing device input schema");
      expect(read.isError).not.toBe(true);
      expect(read.structuredContent).toEqual({
        operations: [
          {
            name: "iot.getIotDevice",
            description: "Read a registered IoT device by ID.",
            inputSchema: z.toJSONSchema(inputSchema, { io: "input" }),
          },
        ],
      });
      expect((await find("read")).structuredContent).toMatchObject({
        operations: [
          { name: "experiments.getExperiment" },
          { name: "protocols.getProtocol" },
          { name: "iot.getIotDevice" },
        ],
      });
      expect((await find("delete")).structuredContent).toEqual({ operations: [] });
      const call = (name: string, input: object) =>
        client.callTool({ name: TOOL_REGISTRY.call_operation.name, arguments: { name, input } });
      expectToolRefusal(await call("protocols.deleteProtocol", {}), "Unknown read operation.");
      const invalid = await call("iot.getIotDevice", { id: crypto.randomUUID() });
      expect(invalid.isError).toBe(true);
      const [issue] = z
        .array(z.object({ type: z.literal("text"), text: z.string() }))
        .length(1)
        .parse(invalid.content);
      expect(issue.text).toContain("deviceId");
    } finally {
      await client.close();
    }
  });
});

describe.each(protocolEras)("search and experiment tools over %s", (era) => {
  async function connect(userId: string) {
    return connectMcpClient(app.application, { token: await tokenFor(userId), era });
  }

  it.each([true, false])(
    "returns the caller's ranked search results with links when calibration access is %s",
    async (includeCalibrations) => {
      const userId = await app.createTestUser({
        email: includeCalibrations ? calibrationEnabledEmail : "calibrations-disabled@example.com",
      });
      const otherId = await app.createTestUser();
      const query = "photosynthesis";
      const { experiment } = await app.createExperiment({
        name: "Photosynthesis trial",
        userId,
        visibility: "public",
      });
      const { experiment: privateExperiment } = await app.createExperiment({
        name: "Photosynthesis private trial",
        userId: otherId,
      });
      const protocol = await app.createProtocol({
        name: "Photosynthesis protocol",
        createdBy: userId,
      });
      const macro = await app.createMacro({ name: "Photosynthesis macro", createdBy: userId });
      const workbook = await app.createWorkbook({
        name: "Photosynthesis workbook",
        createdBy: userId,
      });
      const calibration = await app.createCalibrationDefinition({
        name: "Photosynthesis bench calibration",
        createdBy: userId,
      });
      const organizationId = await app.createOrganization("Photosynthesis Lab", {
        visibility: "public",
      });
      const device = await app.createIotDevice({
        name: "Photosynthesis sensor",
        createdBy: userId,
      });
      const [dashboard] = await app.database
        .insert(experimentDashboards)
        .values({
          experimentId: experiment.id,
          name: "Photosynthesis dashboard",
          createdBy: userId,
        })
        .returning();
      const [visualization] = await app.database
        .insert(experimentVisualizations)
        .values({
          experimentId: experiment.id,
          name: "Photosynthesis chart",
          createdBy: userId,
          chartFamily: "basic",
          chartType: "bar",
          config: {},
          dataConfig: {},
        })
        .returning();
      const experimentPath = `/platform/experiments/${experiment.id}`;
      const paths = {
        experiment: experimentPath,
        protocol: `/platform/protocols/${protocol.id}`,
        macro: `/platform/macros/${macro.id}`,
        workbook: `/platform/workbooks/${workbook.id}`,
        calibration_definition: `/platform/calibrations/${calibration.id}`,
        organization: `/platform/organizations/${organizationId}`,
        device: `/platform/devices/${device.id}`,
        dashboard: `${experimentPath}/dashboards/${dashboard.id}`,
        visualization: `${experimentPath}/analysis/visualizations/${visualization.id}`,
      } satisfies Record<SearchResultType, string>;
      const client = await connect(userId);
      try {
        const useCase = app.module.get(GlobalSearchUseCase);
        const expected = await useCase.execute(userId, query, 20, includeCalibrations);
        assertSuccess(expected);
        const result = await client.callTool({
          name: TOOL_REGISTRY.search.name,
          arguments: { query },
        });
        const types = Object.keys(paths).filter(
          (type) => includeCalibrations || type !== "calibration_definition",
        );
        expect(expected.value.results.map(({ type }) => type).sort()).toEqual(types.sort());
        expect(expected.value.results.map(({ id }) => id)).not.toContain(privateExperiment.id);
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual({
          results: expected.value.results.map(({ type, id, title, subtitle, meta, parent }) => ({
            type,
            id,
            title,
            subtitle,
            meta,
            parent: parent ? { type: parent.type, id: parent.id, title: parent.title } : null,
            url: new URL(paths[type], webBaseUrl).href,
          })),
        });
      } finally {
        await client.close();
      }
    },
  );

  it("pages only the experiments each researcher can open", async () => {
    const userId = await app.createTestUser();
    const otherId = await app.createTestUser();
    const { experiment: firstPrivate } = await app.createExperiment({
      name: "Private trial one",
      userId,
    });
    const { experiment: secondPrivate } = await app.createExperiment({
      name: "Quinoa trial",
      userId,
    });
    const { experiment: publicExperiment } = await app.createExperiment({
      name: "Public trial",
      userId: otherId,
      visibility: "public",
    });
    const client = await connect(userId);
    const otherClient = await connect(otherId);
    const name = TOOL_REGISTRY.list_experiments.name;
    const items = [firstPrivate, secondPrivate, publicExperiment].map(
      ({ id, name, status, visibility }) => ({
        id,
        name,
        status,
        visibility,
        url: new URL(`/platform/experiments/${id}`, webBaseUrl).href,
      }),
    );

    try {
      const first = await client.callTool({ name, arguments: { page: 1, pageSize: 2 } });
      const later = await client.callTool({ name, arguments: { page: 2, pageSize: 2 } });
      const pastEnd = await client.callTool({ name, arguments: { page: 3, pageSize: 2 } });
      const forOther = await otherClient.callTool({ name, arguments: {} });
      const totals = { pageSize: 2, totalCount: 3, totalPages: 2 };
      for (const result of [first, later, pastEnd, forOther]) expect(result.isError).not.toBe(true);
      expect([
        { ...totals, page: 1, items: [items[0], items[1]] },
        { ...totals, page: 1, items: [items[1], items[0]] },
      ]).toContainEqual(first.structuredContent);
      expect(later.structuredContent).toEqual({ ...totals, page: 2, items: items.slice(2) });
      expect(pastEnd.structuredContent).toEqual({ ...totals, page: 3, items: [] });
      expect(forOther.structuredContent).toEqual({
        page: 1,
        pageSize: 20,
        totalCount: 1,
        totalPages: 1,
        items: items.slice(2),
      });

      const related = await client.callTool({ name, arguments: { scope: "related" } });
      expect(related.isError).not.toBe(true);
      expect([
        { page: 1, pageSize: 20, totalCount: 2, totalPages: 1, items: [items[0], items[1]] },
        { page: 1, pageSize: 20, totalCount: 2, totalPages: 1, items: [items[1], items[0]] },
      ]).toContainEqual(related.structuredContent);

      const matching = await client.callTool({ name, arguments: { search: "Quinoa" } });
      expect(matching.isError).not.toBe(true);
      expect(matching.structuredContent).toEqual({
        page: 1,
        pageSize: 20,
        totalCount: 1,
        totalPages: 1,
        items: [items[1]],
      });

      for (const pageSize of [51, "2"]) {
        const refused = await client.callTool({ name, arguments: { pageSize } });
        expect(refused.isError).toBe(true);
      }
    } finally {
      await client.close();
      await otherClient.close();
    }
  });

  it("excludes archived experiments from both list scopes and reads them by ID", async () => {
    const userId = await app.createTestUser();
    const { experiment: active } = await app.createExperiment({
      name: "Current trial",
      status: "active",
      userId,
    });
    const { experiment: archived } = await app.createExperiment({
      name: "Archived trial",
      status: "archived",
      userId,
    });
    const client = await connect(userId);

    try {
      for (const scope of ["all", "related"]) {
        const listed = await client.callTool({
          name: TOOL_REGISTRY.list_experiments.name,
          arguments: { scope },
        });
        expect(listed.isError).not.toBe(true);
        expect(listed.structuredContent).toEqual({
          page: 1,
          pageSize: 20,
          totalCount: 1,
          totalPages: 1,
          items: [
            {
              id: active.id,
              name: active.name,
              status: active.status,
              visibility: active.visibility,
              url: new URL(`/platform/experiments/${active.id}`, webBaseUrl).href,
            },
          ],
        });
      }

      const result = await client.callTool({
        name: TOOL_REGISTRY.get_experiment.name,
        arguments: { id: archived.id },
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        id: archived.id,
        status: "archived",
        url: new URL(`/platform/experiments-archive/${archived.id}`, webBaseUrl).href,
      });
    } finally {
      await client.close();
    }
  });

  it("returns the experiment and the owner shown to an outside reader", async () => {
    const ownerId = await app.createTestUser({ name: "Ada Researcher" });
    const readerId = await app.createTestUser();
    const orgName = "Canopy Lab";
    const orgId = await app.createOrganization(orgName, { visibility: "private" });
    await app.addOrganizationMember(orgId, ownerId, "owner");
    const { experiment: orgExperiment } = await app.createExperiment({
      name: "Organization trial",
      description: "Public results from the lab",
      status: "published",
      userId: ownerId,
      organizationId: orgId,
      visibility: "public",
    });
    const { experiment: personalExperiment } = await app.createExperiment({
      name: "Personal trial",
      userId: ownerId,
      visibility: "public",
    });
    const { experiment: archivedExperiment } = await app.createExperiment({
      name: "Archived organization trial",
      status: "archived",
      userId: ownerId,
      organizationId: orgId,
      visibility: "public",
    });
    const client = await connect(readerId);

    try {
      for (const [experiment, ownerName, segment] of [
        [orgExperiment, orgName, "experiments"],
        [personalExperiment, null, "experiments"],
        [archivedExperiment, orgName, "experiments-archive"],
      ] as const) {
        const { id, name, description, status, visibility, organizationId } = experiment;
        const result = await client.callTool({
          name: TOOL_REGISTRY.get_experiment.name,
          arguments: { id },
        });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual({
          id,
          name,
          description,
          status,
          visibility,
          owner: { id: organizationId, name: ownerName },
          url: new URL(`/platform/${segment}/${id}`, webBaseUrl).href,
        });
      }
    } finally {
      await client.close();
    }
  });

  it("matches the REST refusal for private, missing and malformed experiment IDs", async () => {
    const userId = await app.createTestUser();
    const otherId = await app.createTestUser();
    const { experiment: active } = await app.createExperiment({
      name: "Private trial",
      userId: otherId,
    });
    const { experiment: archived } = await app.createExperiment({
      name: "Archived private trial",
      status: "archived",
      userId: otherId,
    });
    const client = await connect(userId);
    const name = TOOL_REGISTRY.get_experiment.name;

    try {
      for (const [id, status] of [
        [active.id, 403],
        [archived.id, 403],
        [crypto.randomUUID(), 404],
        ["invalid", 400],
      ] as const) {
        const path = app.resolveOrpcPath(experimentContract.getExperiment, { id });
        const response = await app.get(path).withAuth(userId).expect(status);
        const { message } = z.object({ message: z.string().min(1) }).parse(response.body);
        const result = await client.callTool({ name, arguments: { id } });
        expectToolRefusal(result, message, `REST ${status} for ${id}`);
      }
    } finally {
      await client.close();
    }
  });
});
