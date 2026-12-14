import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { callTool, FakeModel } from "@nestjs/ai/testing";
import { HttpException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HttpAdapterHost } from "@nestjs/core";
import { McpRegistry } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { createORPCClient } from "@orpc/client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { ChatClient } from "@tanstack/ai-react";
import { fromChatTransport } from "@tanstack/ai-vercel-compat";
import { DefaultChatTransport } from "ai";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import { zExperimentDataResponse } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  zListExperimentTablesToolOutput,
  zReadExperimentRowsToolOutput,
} from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import { experimentContract } from "@repo/api/domains/experiment/experiment.contract";
import type { SearchResultType } from "@repo/api/domains/search/search.schema";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import {
  eq,
  experimentDashboards,
  experiments,
  experimentVisualizations,
  jwks,
  protocolMacros,
  sql,
  workbooks,
  workbookVersions,
} from "@repo/database";
import { checkToolRegistry } from "@repo/mcp/check-tool-registry";
import { TOOL_NAMES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";
import type { ToolName } from "@repo/mcp/tool-registry";

import { AppError, assertSuccess, failure } from "../common/utils/fp-utils";
import { assistantRead } from "../common/utils/private-read";
import { ExperimentStoreReadsService } from "../experiments/application/services/experiment-store-reads.service";
import { GetExperimentDataUseCase } from "../experiments/application/use-cases/experiment-data/get-experiment-data/get-experiment-data";
import { ExperimentRepository } from "../experiments/core/repositories/experiment.repository";
import { GlobalSearchUseCase } from "../search/application/use-cases/global-search/global-search";
import { AssistantModel } from "../test/assistant-model";
import { AssistantModule, AssistantTurns } from "../test/assistant.module";
import { startPostHogFlagReceiver } from "../test/posthog-flag-receiver";
import { TestHarness } from "../test/test-harness";
import { DeleteUserUseCase } from "../users/application/use-cases/delete-user/delete-user";
import { PublishVersionUseCase } from "../workbooks/application/use-cases/publish-version/publish-version";
import {
  InternalOperationDispatch,
  MAX_OPERATION_RESPONSE_BYTES,
  OPERATION_CANCELLED_STATUS,
  OPERATION_TIMEOUT_MS,
} from "./internal-operation-dispatch";
import type { OperationLimits } from "./internal-operation-dispatch";
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from "./mcp-routes";
import { ENROLLED_OPERATIONS, enrolledOperation } from "./operation-catalogue";

const app = TestHarness.App;
const NO_ANSWER = "The read did not return an answer this tool can pass on.";
const written: string[] = [];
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
    [FEATURE_FLAGS.STORE_EXPERIMENT_READS]: true,
  }));
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubEnv("POSTHOG_HOST", postHog.origin);
  await app.setup({
    extraImports: [AssistantModule],
    useProductionBodyParser: true,
    logTo: { write: (line) => written.push(line) },
  });
  webBaseUrl = app.module.get(ConfigService).getOrThrow<string>("email.baseUrl");
});

beforeEach(async () => {
  await app.beforeEach();
  app.sessionLookup.mockClear();
  written.length = 0;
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

interface Researcher {
  id: string;
  email: string;
  cookie: string;
  token: string;
}

async function researcher(email: string): Promise<Researcher> {
  const id = await app.createTestUser({ email, emailVerified: true, name: email });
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
  return { id, email, cookie, token: await tokenFor(id) };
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
    "refuses an unauthorized %s fetch call before the body ends",
    async (revision) => {
      const userId = await app.createTestUser();
      const { experiment } = await app.createExperiment({
        name: "Public trial",
        userId,
        visibility: "public",
      });
      const name = TOOL_REGISTRY.fetch.name;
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
        list_experiment_tables: { id: experiment.id },
        read_experiment_rows: { id: experiment.id, tableName: "raw_data" },
        list_experiments: {},
        fetch: { id: experiment.id },
        find_operation: { query: "protocols" },
        call_operation: { name: "protocols.listProtocols", input: {} },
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
          await expectClosed(TOOL_REGISTRY.fetch.name, { id });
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
    const email = `browser-session-${crypto.randomUUID()}@example.com`;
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
          tools.find(({ name }) => name === TOOL_REGISTRY.fetch.name)?.inputSchema,
        ).toMatchObject({
          properties: {
            id: { type: "string", format: "uuid" },
            type: { enum: ["experiment", "protocol", "macro", "workbook"] },
            offset: { type: "integer", minimum: 0 },
            revision: { type: "string" },
          },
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

describe.each(protocolEras)("experiment data over %s", (era) => {
  const list = TOOL_REGISTRY.list_experiment_tables.name;
  const read = TOOL_REGISTRY.read_experiment_rows.name;
  const tableName = "raw_data";
  const contributor = { name: "Synthetic Contributor", image: "https://example.com/avatar.png" };

  async function seed(visibility: "public" | "private", questions: Record<string, string> = {}) {
    const owner = await app.createTestUser(contributor);
    const {
      experiment: { id },
    } = await app.createExperiment({
      name: "Field trial",
      userId: owner,
      visibility,
      anonymizeContributors: visibility === "public",
    });
    await app.store.insert({
      table: "measurements",
      format: "JSONEachRow",
      values: Array.from({ length: 102 }, (_, index) => ({
        experiment_id: id,
        id: index + 1,
        user_id: owner,
        timestamp: `2026-10-19 13:00:00.${String(index).padStart(6, "0")}`,
        processed_timestamp: "2026-10-19 13:00:03",
        device_name: index === 0 ? "other" : "measurement-marker",
        questions_data: questions,
        annotations: [],
        _commit_version: 1,
        _commit_timestamp: "2026-10-19 13:00:04",
      })),
    });
    return { id, owner };
  }

  it("reads exact listed names without splitting commas or trimming spaces", async () => {
    const fields = { plot: "plain", " plot ": "padded", "plot,id": "combined" };
    const { id, owner } = await seed("private", fields);
    await app.store.insert({
      table: "payload_schemas",
      format: "JSONEachRow",
      values: [
        {
          experiment_id: id,
          table_type: "static",
          identifier: tableName,
          payload: "questions_data",
          schema: "OBJECT<plot: STRING, ` plot `: STRING, `plot,id`: STRING>",
          _commit_version: 1,
        },
      ],
    });
    const client = await connectMcpClient(app.application, { token: await tokenFor(owner), era });
    try {
      const tables = await client.callTool({ name: list, arguments: { id } });
      const [raw] = zListExperimentTablesToolOutput.parse(tables.structuredContent).tables;
      const names = raw.columns.map(({ name }) => name);
      expect(names).toEqual(expect.arrayContaining(Object.keys(fields)));

      const select = (columns: string[]) =>
        client.callTool({ name: read, arguments: { id, tableName, columns, pageSize: 1 } });
      const selected = await select([" plot ", "plot,id"]);
      const page = zReadExperimentRowsToolOutput.parse(selected.structuredContent);
      expect(page.columns.map(({ name }) => name).sort()).toEqual([" plot ", "plot,id"]);
      expect(page.rows).toEqual([{ " plot ": "padded", "plot,id": "combined" }]);
      expect((await select(["plot"])).structuredContent).toMatchObject({
        rows: [{ plot: "plain" }],
      });

      const execute = vi.spyOn(app.module.get(GetExperimentDataUseCase), "execute");
      for (const name of [" plot", "plot,device_name"]) {
        expect((await select([name])).isError).toBe(true);
      }
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("lists and pages a private table for a collaborator and matches Data tab refusals for another account", async () => {
    const { id } = await seed("private");
    const reader = await app.createTestUser();
    const other = await app.createTestUser();
    await app.addExperimentCollaborator(id, reader);
    const client = await connectMcpClient(app.application, { token: await tokenFor(reader), era });
    const denied = await connectMcpClient(app.application, { token: await tokenFor(other), era });
    try {
      const tables = await client.callTool({ name: list, arguments: { id } });
      const [raw] = zListExperimentTablesToolOutput.parse(tables.structuredContent).tables;
      expect(raw.columns).toContainEqual(expect.objectContaining({ name: "contributor" }));
      expect(tables.structuredContent).toEqual({
        tables: [
          {
            identifier: tableName,
            displayName: "Raw Data",
            totalRows: 102,
            columns: raw.columns,
          },
        ],
      });
      const page = await client.callTool({ name: read, arguments: { id, tableName } });
      expect(page.structuredContent).toMatchObject({
        page: 1,
        pageSize: 100,
        totalRows: 102,
        totalPages: 2,
        nextPage: 2,
      });
      expect(zReadExperimentRowsToolOutput.parse(page.structuredContent).rows).toHaveLength(100);
      expect(JSON.stringify(page.structuredContent)).toContain(contributor.name);
      expect(page.structuredContent).not.toHaveProperty("catalog_name");

      for (const [name, path, args] of [
        [list, "tables", { id }],
        [read, "data?tableName=raw_data", { id, tableName }],
      ] as const) {
        const response = await app
          .get(`/api/v1/experiments/${id}/${path}`)
          .withAuth(other)
          .expect(403);
        const { message } = z.object({ message: z.string() }).parse(response.body);
        expectToolRefusal(await denied.callTool({ name, arguments: args }), message);
      }
    } finally {
      await client.close();
      await denied.close();
    }
  });

  it("uses the same pseudonyms as the public Data tab through the last filtered page and keeps rows and filters out of logs", async () => {
    const { id, owner } = await seed("public");
    const reader = await app.createTestUser();
    // The in-process test client skips the middleware that scopes the agent log policy.
    const client = new Client(
      { name: "openjii-data-spec", version: "1.0" },
      { versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(MCP_PATH, await app.application.getUrl()), {
        requestInit: { headers: { Authorization: `Bearer ${await tokenFor(reader)}` } },
      }),
    );
    const columns = ["id", "contributor", "device_name"];
    const filters = [{ column: "device_name", operator: "equals", value: "measurement-marker" }];
    try {
      const response = await app
        .post(`/api/v1/experiments/${id}/data/query`)
        .withAuth(reader)
        .send({
          tableName,
          columns: columns.join(","),
          filters,
          page: 1,
          pageSize: 100,
          orderBy: "timestamp",
          orderDirection: "DESC",
        })
        .expect(200);
      const firstRows = zExperimentDataResponse.parse(response.body)[0].data?.rows;
      expect(firstRows).toHaveLength(100);
      const masked = z.string().parse(firstRows?.[0].contributor);
      const { id: pseudonym } = z
        .object({ id: z.string().regex(/^Contributor-[A-F0-9]{6}$/) })
        .parse(JSON.parse(masked));
      expect(JSON.parse(masked)).toEqual({ id: pseudonym, name: pseudonym, avatar: null });

      written.length = 0;
      const call = (args: Record<string, unknown>) =>
        client.callTool({ name: read, arguments: { id, tableName, columns, filters, ...args } });
      const full = await client.callTool({ name: read, arguments: { id, tableName, pageSize: 1 } });
      expect(full.structuredContent).toMatchObject({ rows: [{ contributor: masked }] });
      const first = await call({});
      expect(first.structuredContent).toMatchObject({
        totalRows: 101,
        pageSize: 100,
        nextPage: 2,
        rows: firstRows,
      });
      const last = await call({ page: 2 });
      expect(last.structuredContent).toMatchObject({
        totalRows: 101,
        nextPage: null,
        rows: [{ id: "2", contributor: masked }],
      });
      const byId = (value: string) =>
        call({ filters: [{ column: "contributor.id", operator: "equals", value }], pageSize: 1 });
      expect((await byId(pseudonym)).structuredContent).toMatchObject({
        totalRows: 102,
        nextPage: 2,
      });
      expect((await byId(owner)).structuredContent).toMatchObject({
        rows: [],
        totalRows: 0,
        nextPage: null,
      });
      for (const args of [
        { columns: ["contributor.name"] },
        { filters: [{ column: "contributor.name", operator: "equals", value: contributor.name }] },
        { tableName: "unknown-table-marker" },
        { tableName: "device" },
      ]) {
        const refusal = await call(args);
        expect(refusal.isError).toBe(true);
        expect(JSON.stringify(refusal)).not.toMatch(
          /unknown-table-marker|Synthetic Contributor|measurement-marker/,
        );
      }
      vi.spyOn(app.module.get(ExperimentStoreReadsService), "runQuery").mockResolvedValueOnce(
        failure(AppError.badRequest("SELECT measurement-marker")),
      );
      const failed = await call({});
      expect(failed.isError).toBe(true);
      expect(JSON.stringify(failed)).not.toContain("measurement-marker");
      const execute = vi.spyOn(app.module.get(GetExperimentDataUseCase), "execute");
      for (const invalid of [{ pageSize: 101 }, { pageSize: "2" }, { limit: 101 }]) {
        expect((await call(invalid)).isError).toBe(true);
      }
      expect(execute).not.toHaveBeenCalled();
      execute.mockResolvedValueOnce(failure(AppError.timeout("measurement-marker")));
      expectToolRefusal(
        await call({}),
        "The read timed out. Ask for fewer rows with a smaller pageSize.",
      );

      const recorded = written.join("\n");
      expect(recorded).toContain("getExperimentData");
      for (const value of [owner, contributor.name, contributor.image, "unknown-table-marker"]) {
        expect(JSON.stringify([full, first, last])).not.toContain(value);
        expect(recorded).not.toContain(value);
      }
      expect(recorded).not.toContain(pseudonym);
      expect(recorded).not.toContain("measurement-marker");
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

        const scoped = await client.callTool({
          name: TOOL_REGISTRY.search.name,
          arguments: {
            query,
            types: ["experiment", "protocol", "macro"],
            excludeTypes: ["macro"],
            sort: [{ field: "name", direction: "desc" }],
          },
        });
        expect(scoped.structuredContent).toEqual({
          results: [
            expect.objectContaining({ id: experiment.id }),
            expect.objectContaining({ id: protocol.id }),
          ],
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
        name: TOOL_REGISTRY.fetch.name,
        arguments: { id: archived.id },
      });
      expect(result.isError).not.toBe(true);
      const { content } = z.object({ content: z.string() }).parse(result.structuredContent);
      expect(JSON.parse(content)).toMatchObject({ status: "archived" });
      expect(result.structuredContent).toMatchObject({
        type: "experiment",
        id: archived.id,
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
          name: TOOL_REGISTRY.fetch.name,
          arguments: { id },
        });
        expect(result.isError).not.toBe(true);
        const answer = z
          .object({ content: z.string(), title: z.string(), url: z.string() })
          .parse(result.structuredContent);
        expect(answer.title).toBe(name);
        expect(answer.url).toBe(new URL(`/platform/${segment}/${id}`, webBaseUrl).href);
        expect(JSON.parse(answer.content)).toMatchObject({
          name,
          description,
          status,
          visibility,
          owner: { id: organizationId, name: ownerName },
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
    const name = TOOL_REGISTRY.fetch.name;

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
        const result = await client.callTool({ name, arguments: { id, type: "experiment" } });
        expectToolRefusal(result, message, `REST ${status} for ${id}`);
      }
    } finally {
      await client.close();
    }
  });
});

describe.each(protocolEras)("operation catalogue over %s", (era) => {
  type Mcp = Awaited<ReturnType<typeof connectMcpClient>>;

  /** The path the web client's own oRPC link requests for this read and input. */
  async function webPath(name: string, input: Record<string, unknown>) {
    let requested: URL | undefined;
    const web = createORPCClient<
      Record<string, Record<string, (input: unknown) => Promise<unknown>>>
    >(
      new OpenAPILink(contract, {
        url: "http://web.invalid",
        fetch: (request) => {
          requested = new URL(request.url);
          return Promise.resolve(Response.json(null));
        },
      }),
    );
    const [domain, procedure] = name.split(".");
    await web[domain][procedure](input);
    if (!requested) throw new Error(`The web client sent no request for ${name}`);
    return `${requested.pathname}${requested.search}`;
  }

  /** The web API's answer to a researcher's browser session. */
  async function rest(name: string, input: Record<string, unknown>, cookie: string) {
    const response = await app.get(await webPath(name, input)).set("Cookie", cookie);
    return { status: response.status, body: response.body as unknown };
  }

  function call(client: Mcp, name: string, input: Record<string, unknown>) {
    return client.callTool({ name: TOOL_REGISTRY.call_operation.name, arguments: { name, input } });
  }

  async function expectSameAnswer(
    client: Mcp,
    name: string,
    input: Record<string, unknown>,
    cookie: string,
  ) {
    const [tool, web] = await Promise.all([call(client, name, input), rest(name, input, cookie)]);
    if (web.status === 200) {
      expect(tool.isError, name).not.toBe(true);
      expect(tool.structuredContent, name).toEqual({ result: web.body });
    } else {
      const { message } = z.object({ message: z.string().min(1) }).parse(web.body);
      expectToolRefusal(tool, message, `${name} REST ${web.status}`);
    }
    return web;
  }

  async function fixtures() {
    const owner = await researcher(`owner-${crypto.randomUUID()}@example.com`);
    const other = await researcher(`other-${crypto.randomUUID()}@example.com`);
    const protocol = await app.createProtocol({
      name: "Private chlorophyll protocol",
      createdBy: owner.id,
      visibility: "private",
    });
    const otherProtocol = await app.createProtocol({
      name: "Other private protocol",
      createdBy: other.id,
      visibility: "private",
    });
    const publicProtocol = await app.createProtocol({
      name: "Public chlorophyll protocol",
      createdBy: other.id,
      visibility: "public",
    });
    const macro = await app.createMacro({
      name: "Private chlorophyll macro",
      createdBy: owner.id,
      visibility: "private",
    });
    await app.database
      .insert(protocolMacros)
      .values({ protocolId: protocol.id, macroId: macro.id });
    const workbook = await app.createWorkbook({
      name: "Private chlorophyll workbook",
      createdBy: owner.id,
      visibility: "private",
    });
    const [version] = await app.database
      .insert(workbookVersions)
      .values({ workbookId: workbook.id, version: 1, cells: [], createdBy: owner.id })
      .returning();
    app.sessionLookup.mockImplementation((options) => auth.api.getSession(options));
    return { owner, other, protocol, otherProtocol, publicProtocol, macro, workbook, version };
  }

  async function withClients<T>(
    tokens: string[],
    run: (...clients: Mcp[]) => Promise<T>,
  ): Promise<T> {
    const clients = await Promise.all(
      tokens.map((token) => connectMcpClient(app.application, { token, era })),
    );
    try {
      return await run(...clients);
    } finally {
      await Promise.all(clients.map((client) => client.close()));
      app.afterEach();
    }
  }

  it("answers and refuses every enrolled read as the web API does for each researcher", async () => {
    const f = await fixtures();
    const searchTerm = "chlorophyll & ü/+";
    // One entry per enrolled read: a read joins the catalogue only with its comparison here.
    const parity = {
      "protocols.listProtocols": {
        inputs: [
          {},
          {
            search: "chlorophyll",
            page: 1,
            pageSize: 5,
            visibility: ["private", "public"],
            sort: [{ field: "name", direction: "asc" }],
          },
          { search: searchTerm, page: 2 },
        ],
        hidden: f.protocol.id,
      },
      "protocols.listCompatibleMacros": { inputs: [{ id: f.protocol.id }], private: true },
      "macros.listMacros": {
        inputs: [{}, { search: "chlorophyll", page: 1, fields: "summary" }],
        hidden: f.macro.id,
      },
      "macros.listCompatibleProtocols": { inputs: [{ id: f.macro.id }], private: true },
      "workbooks.listWorkbooks": {
        inputs: [{}, { search: "chlorophyll", page: 1, pageSize: 1 }],
        hidden: f.workbook.id,
      },
      "workbooks.listWorkbookVersions": { inputs: [{ id: f.workbook.id }], private: true },
      "workbooks.getWorkbookVersion": {
        inputs: [{ id: f.workbook.id, versionId: f.version.id }],
        private: true,
      },
    } satisfies Record<
      string,
      { inputs: Record<string, unknown>[]; hidden?: string; private?: true }
    >;
    expect(Object.keys(parity).sort()).toEqual(ENROLLED_OPERATIONS.map(({ name }) => name).sort());

    await withClients([f.owner.token, f.other.token], async (ownerMcp, otherMcp) => {
      for (const [name, testCase] of Object.entries(parity)) {
        for (const input of testCase.inputs) {
          const mine = await expectSameAnswer(ownerMcp, name, input, f.owner.cookie);
          const theirs = await expectSameAnswer(otherMcp, name, input, f.other.cookie);
          expect(mine.status, name).toBe(200);
          if ("private" in testCase) expect(theirs.status, name).toBe(403);
          if ("hidden" in testCase && Object.keys(input).length === 0) {
            const ids = (body: unknown) =>
              z
                .array(z.object({ id: z.string() }))
                .parse(body)
                .map(({ id }) => id);
            expect(ids(mine.body), name).toContain(testCase.hidden);
            expect(ids(theirs.body), name).not.toContain(testCase.hidden);
          }
        }
      }
      const ownList = await call(ownerMcp, "protocols.listProtocols", {});
      const listed = z
        .object({ result: z.array(z.object({ id: z.string() })) })
        .parse(ownList.structuredContent);
      expect(listed.result.map(({ id }) => id)).toEqual(
        expect.arrayContaining([f.protocol.id, f.publicProtocol.id]),
      );
      expect(listed.result.map(({ id }) => id)).not.toContain(f.otherProtocol.id);
    });
  });

  it("publishes and accepts the web API's GUIDs in every path parameter", async () => {
    const { owner, workbook, version } = await fixtures();
    const guid = "11111111-1111-1111-1111-111111111111";
    await withClients([owner.token], async (client) => {
      for (const [name, field, rest] of [
        ["protocols.listCompatibleMacros", "id", {}],
        ["macros.listCompatibleProtocols", "id", {}],
        ["workbooks.listWorkbookVersions", "id", {}],
        ["workbooks.getWorkbookVersion", "id", { versionId: version.id }],
        ["workbooks.getWorkbookVersion", "versionId", { id: workbook.id }],
      ] as const) {
        const found = await client.callTool({
          name: TOOL_REGISTRY.find_operation.name,
          arguments: { query: name },
        });
        const { operations } = z
          .object({
            operations: z.tuple([
              z.object({ name: z.literal(name), inputSchema: z.record(z.string(), z.unknown()) }),
            ]),
          })
          .parse(found.structuredContent);
        const published = z.fromJSONSchema(operations[0].inputSchema);
        expect(published.safeParse({ ...rest, [field]: "nope" }).success).toBe(false);
        for (const value of [guid, crypto.randomUUID()]) {
          const input = { ...rest, [field]: value };
          expect(published.safeParse(input).success, `${name}.${field}`).toBe(true);
          const missing = await expectSameAnswer(client, name, input, owner.cookie);
          expect(missing.status, `${name}.${field}`).toBe(404);
        }
      }
    });
  });

  it("answers a published version with private sources as the web API does for a workbook reader", async () => {
    const f = await fixtures();
    const protocolCode = [{ sentinel: "frozen protocol code" }];
    const macroCode = "print('frozen macro code')";
    const protocol = await app.createProtocol({
      name: "Publisher's private protocol",
      code: protocolCode,
      createdBy: f.owner.id,
      visibility: "private",
    });
    const macro = await app.createMacro({
      name: "Publisher's private macro",
      code: macroCode,
      language: "python",
      createdBy: f.owner.id,
      visibility: "private",
    });
    const workbook = await app.createWorkbook({
      name: "Shared workbook with private sources",
      createdBy: f.owner.id,
      visibility: "public",
      cells: [
        { id: "measure", type: "protocol", payload: { protocolId: protocol.id, version: 1 } },
        { id: "analyse", type: "macro", payload: { macroId: macro.id, language: "python" } },
      ],
    });
    const published = await app.module.get(PublishVersionUseCase).execute(workbook.id, f.owner.id);
    assertSuccess(published);
    const { experiment } = await app.createExperiment({
      name: "Publisher's private experiment",
      userId: f.owner.id,
      visibility: "private",
    });
    await app.database
      .update(experiments)
      .set({ workbookId: workbook.id, workbookVersionId: published.value.id })
      .where(eq(experiments.id, experiment.id));

    for (const [operation, id] of [
      ["protocols.getProtocol", protocol.id],
      ["macros.getMacro", macro.id],
      ["experiments.getExperiment", experiment.id],
    ] as const) {
      expect((await rest(operation, { id }, f.owner.cookie)).status, operation).toBe(200);
      expect((await rest(operation, { id }, f.other.cookie)).status, operation).toBe(403);
    }

    await withClients([f.other.token], async (otherMcp) => {
      const listed = await expectSameAnswer(
        otherMcp,
        "workbooks.listWorkbooks",
        {},
        f.other.cookie,
      );
      expect(listed.status).toBe(200);
      // OJD-2884: the web API can count an experiment the reader cannot open. Assert parity
      // above and the field's presence here so the eventual count correction can pass.
      const rows = z.array(z.object({ id: z.string(), experimentCount: z.number().optional() }));
      const row = rows.parse(listed.body).find(({ id }) => id === workbook.id);
      expect(row?.experimentCount).toEqual(expect.any(Number));
      const page = await expectSameAnswer(
        otherMcp,
        "workbooks.listWorkbooks",
        { search: "Shared workbook", page: 1 },
        f.other.cookie,
      );
      expect(page.status).toBe(200);
      expect(z.object({ items: rows }).parse(page.body).items).toContainEqual(row);
      const versions = await expectSameAnswer(
        otherMcp,
        "workbooks.listWorkbookVersions",
        { id: workbook.id },
        f.other.cookie,
      );
      expect(versions.status).toBe(200);
      expect(versions.body).toContainEqual(expect.objectContaining({ id: published.value.id }));
      const version = await expectSameAnswer(
        otherMcp,
        "workbooks.getWorkbookVersion",
        { id: workbook.id, versionId: published.value.id },
        f.other.cookie,
      );
      expect(version.status).toBe(200);
      expect(version.body).toMatchObject({
        id: published.value.id,
        entitySnapshots: {
          protocols: { [protocol.id]: { code: protocolCode } },
          macros: { [macro.id]: { code: macroCode } },
        },
      });
    });
  });

  it("keeps refusing the MCP token at every enrolled REST route", async () => {
    const f = await fixtures();
    const inputs: Record<string, Record<string, string>> = {
      "protocols.listProtocols": {},
      "protocols.listCompatibleMacros": { id: f.protocol.id },
      "macros.listMacros": {},
      "macros.listCompatibleProtocols": { id: f.macro.id },
      "workbooks.listWorkbooks": {},
      "workbooks.listWorkbookVersions": { id: f.workbook.id },
      "workbooks.getWorkbookVersion": { id: f.workbook.id, versionId: f.version.id },
    };
    expect(Object.keys(inputs).sort()).toEqual(ENROLLED_OPERATIONS.map(({ name }) => name).sort());
    for (const { name } of ENROLLED_OPERATIONS) {
      const path = await enrolledOperation(name).requestPath(inputs[name]);
      await app.get(path).set("Authorization", `Bearer ${f.owner.token}`).expect(401);
      for (const forged of [f.owner.id, randomBytes(32).toString("base64url")]) {
        await app.get(path).set("x-openjii-operation-dispatch", forged).expect(401);
        await app
          .get(path)
          .set("Authorization", `Bearer ${f.owner.token}`)
          .set("x-openjii-operation-dispatch", forged)
          .expect(401);
      }
    }
    app.afterEach();
  });

  it("runs a read as the token's researcher alone, whatever else the MCP request carries", async () => {
    const f = await fixtures();
    const expected = await rest("protocols.listProtocols", {}, f.owner.cookie);
    const resource = new URL(MCP_PATH, await app.application.getUrl());
    const client = new Client(
      { name: "operation-catalogue-spec", version: "1.0" },
      { versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" } },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(resource, {
          requestInit: {
            headers: {
              Authorization: `Bearer ${f.owner.token}`,
              Cookie: f.other.cookie,
              "x-api-key": "jii_not_a_key",
            },
          },
        }),
      );
      app.sessionLookup.mockClear();
      const listed = await call(client, "protocols.listProtocols", {});
      expect(listed.structuredContent).toEqual({ result: expected.body });
      const versions = await call(client, "workbooks.listWorkbookVersions", { id: f.workbook.id });
      expect(versions.isError).not.toBe(true);
      expect(app.sessionLookup).not.toHaveBeenCalled();
    } finally {
      await client.close();
      app.afterEach();
    }
  });

  it("gives the read the MCP request's log id", async () => {
    const userId = await app.createTestUser();
    // An MCP request keeps only a well-formed trace root as its log id.
    const traceRoot = `1-${randomBytes(4).toString("hex")}-${randomBytes(12).toString("hex")}`;
    const server = app.module.get(HttpAdapterHost).httpAdapter.getHttpServer() as Server;
    const seen: unknown[] = [];
    const record = (request: IncomingMessage) => {
      if (request.url?.startsWith("/api/v1/")) seen.push((request as { id?: unknown }).id);
    };
    server.on("request", record);
    const client = new Client(
      { name: "operation-catalogue-spec", version: "1.0" },
      { versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" } },
    );
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(MCP_PATH, await app.application.getUrl()), {
          requestInit: {
            headers: {
              Authorization: `Bearer ${await tokenFor(userId)}`,
              "x-amzn-trace-id": `Root=${traceRoot};Sampled=1`,
            },
          },
        }),
      );
      const listed = await call(client, "workbooks.listWorkbooks", {});
      expect(listed.isError).not.toBe(true);
      expect(seen).toEqual([traceRoot]);
    } finally {
      server.off("request", record);
      await client.close();
    }
  });

  it("answers concurrent calls from two researchers each as their own", async () => {
    const f = await fixtures();
    await withClients([f.owner.token, f.other.token], async (ownerMcp, otherMcp) => {
      const input = { id: f.workbook.id };
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          call(index % 2 === 0 ? ownerMcp : otherMcp, "workbooks.listWorkbookVersions", input),
        ),
      );
      results.forEach((result, index) => {
        if (index % 2 === 0) {
          expect(result.structuredContent).toMatchObject({ result: [{ id: f.version.id }] });
        } else {
          expect(result.isError).toBe(true);
        }
      });
    });
  });

  it("sends the read only validated input and refuses the rest before dispatch", async () => {
    const user = await app.createTestUser();
    const server = app.module.get(HttpAdapterHost).httpAdapter.getHttpServer() as Server;
    const inner: string[] = [];
    const record = (request: IncomingMessage) => {
      if (request.url?.startsWith("/api/v1/")) inner.push(request.url);
    };
    server.on("request", record);
    try {
      await withClients([await tokenFor(user)], async (client) => {
        const sorted = await call(client, "protocols.listProtocols", {
          sort: [{ field: "name", direction: "asc", injected: "sentinel-extra-key" }],
        });
        expect(sorted.isError).not.toBe(true);
        expect(inner).toHaveLength(1);
        expect(inner[0]).toContain("sort%5B0%5D%5Bfield%5D=name");
        expect(inner[0]).not.toContain("sentinel-extra-key");
        expect(inner[0]).not.toContain("injected");

        for (const [input, field] of [
          [{ page: true }, "page"],
          [{ search: "x".repeat(9000) }, "search"],
        ] as const) {
          const refused = await call(client, "protocols.listProtocols", input);
          expect(refused.isError, field).toBe(true);
          expect(JSON.stringify(refused.content), field).toContain(field);
        }
        expect(inner).toHaveLength(1);
      });
    } finally {
      server.off("request", record);
    }
  });

  it("finds reads with their schemas and refuses unknown reads and invalid input by field", async () => {
    const user = await app.createTestUser();
    await withClients([await tokenFor(user)], async (client) => {
      const find = (query: string) =>
        client.callTool({ name: TOOL_REGISTRY.find_operation.name, arguments: { query } });
      const exact = await find("workbooks.listWorkbooks");
      const { inputSchema } = contract.workbooks.listWorkbooks["~orpc"];
      if (!inputSchema) throw new Error("Missing workbook list input schema");
      expect(exact.isError).not.toBe(true);
      expect(exact.structuredContent).toEqual({
        operations: [
          {
            name: "workbooks.listWorkbooks",
            description: enrolledOperation("workbooks.listWorkbooks").description,
            inputSchema: z.toJSONSchema(inputSchema, { io: "input" }),
          },
        ],
      });
      const compatible = z
        .object({ operations: z.array(z.object({ name: z.string() })) })
        .parse((await find("macros compatible with a protocol")).structuredContent);
      expect(compatible.operations[0].name).toBe("protocols.listCompatibleMacros");
      expect((await find("delete")).structuredContent).toEqual({ operations: [] });

      for (const name of [
        "protocols.deleteProtocol",
        "protocols.getProtocol",
        "iot.getIotDevice",
      ]) {
        expectToolRefusal(
          await call(client, name, {}),
          `${name} is not a read this tool can run. Use find_operation to find one.`,
        );
      }
      for (const [name, input, field] of [
        [
          "workbooks.getWorkbookVersion",
          { id: crypto.randomUUID(), versionId: "nope" },
          "versionId",
        ],
        ["protocols.listProtocols", { pageSize: 500 }, "pageSize"],
        ["macros.listMacros", { language: "fortran" }, "language"],
      ] as const) {
        const refused = await call(client, name, input);
        expect(refused.isError, name).toBe(true);
        const [issue] = z
          .array(z.object({ type: z.literal("text"), text: z.string() }))
          .length(1)
          .parse(refused.content);
        expect(issue.text, name).toContain(field);
      }
    });
  });
});

describe("internal operation dispatch", () => {
  async function principal() {
    const id = await app.createTestUser({
      name: "Dispatch Researcher",
      email: "dispatch@example.com",
    });
    await app.createWorkbook({ name: "Dispatch workbook", createdBy: id, visibility: "private" });
    return { id, name: "Dispatch Researcher", email: "dispatch@example.com" };
  }

  function dispatchWith(limits: Partial<OperationLimits> = {}) {
    return new InternalOperationDispatch(app.module.get(HttpAdapterHost), {
      timeoutMs: OPERATION_TIMEOUT_MS,
      maxResponseBytes: MAX_OPERATION_RESPONSE_BYTES,
      ...limits,
    });
  }

  it("listens on the loopback address only and closes on shutdown", async () => {
    const user = await principal();
    const served = app.module.get(InternalOperationDispatch);
    await served.get("/api/v1/workbooks", user);
    expect(served.address()?.address).toBe("127.0.0.1");

    const dispatch = dispatchWith();
    await expect(dispatch.get("/api/v1/workbooks", user)).resolves.toMatchObject([
      { name: "Dispatch workbook" },
    ]);
    const port = dispatch.address()?.port;
    expect(dispatch.address()?.address).toBe("127.0.0.1");
    dispatch.onApplicationShutdown();
    expect(dispatch.address()).toBeNull();
    await expect(fetch(`http://127.0.0.1:${port}/api/v1/workbooks`)).rejects.toThrow();
  });

  it("accepts each dispatch value once, for its own path and method only", async () => {
    const user = await principal();
    const statuses: number[] = [];
    class Replaying extends InternalOperationDispatch {
      protected override async send(sent: Parameters<InternalOperationDispatch["send"]>[0]) {
        const status = async (changes: Partial<typeof sent>) => {
          const response = await super.send({ ...sent, ...changes });
          response.resume();
          return response.statusCode ?? 0;
        };
        if (sent.path.endsWith("?mode=other-path")) {
          statuses.push(await status({ path: "/api/v1/macros" }));
        } else if (sent.path.endsWith("?mode=post")) {
          statuses.push(await status({ method: "POST" }));
        } else {
          statuses.push(await status({}), await status({}));
        }
        return super.send(sent);
      }
    }
    const dispatch = new Replaying(app.module.get(HttpAdapterHost));
    try {
      for (const mode of ["other-path", "post", "replay"]) {
        await expect(dispatch.get(`/api/v1/workbooks?mode=${mode}`, user)).rejects.toThrow(
          "The read did not return an answer this tool can pass on.",
        );
      }
      expect(statuses).toEqual([401, 401, 200, 401]);
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("ends a read past its time limit with a message to narrow the request", async () => {
    const user = await principal();
    const dispatch = dispatchWith({ timeoutMs: 1 });
    try {
      await expect(dispatch.get("/api/v1/workbooks", user)).rejects.toMatchObject({
        status: 504,
        message:
          "The read took longer than 0.001 seconds. Narrow the request, for example with a search " +
          "term or a page, and try again.",
      });
      await expect(
        app.module.get(InternalOperationDispatch).get("/api/v1/workbooks", user),
      ).resolves.toHaveLength(1);
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("preserves a failure unrelated to the caller's abort", async () => {
    const user = await principal();
    const caller = new AbortController();
    const failure = new Error("Unrelated connection failure");
    class BrokenDispatch extends InternalOperationDispatch {
      protected override send(): Promise<IncomingMessage> {
        caller.abort();
        return Promise.reject(failure);
      }
    }
    const dispatch = new BrokenDispatch(app.module.get(HttpAdapterHost));
    try {
      await expect(dispatch.get("/api/v1/workbooks", user, { signal: caller.signal })).rejects.toBe(
        failure,
      );
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("cancels the read after the response headers have arrived", async () => {
    const user = await principal();
    const caller = new AbortController();
    const upstream = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" }).flushHeaders();
    });
    class StreamedDispatch extends InternalOperationDispatch {
      protected override async send(sent: Parameters<InternalOperationDispatch["send"]>[0]) {
        const response = await super.send(sent);
        setImmediate(() => caller.abort());
        return response;
      }
    }
    const dispatch = new StreamedDispatch({
      httpAdapter: { getHttpServer: () => upstream },
    } as unknown as HttpAdapterHost);
    try {
      await expect(
        dispatch.get("/api/v1/workbooks", user, { signal: caller.signal }),
      ).rejects.toMatchObject({ status: OPERATION_CANCELLED_STATUS });
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("abandons the read and its dispatch value when the caller leaves mid-read", async () => {
    const user = await principal();
    class Watched extends InternalOperationDispatch {
      get waiting() {
        return this.pending.size;
      }
    }
    const dispatch = new Watched(app.module.get(HttpAdapterHost));
    const server = app.module.get(HttpAdapterHost).httpAdapter.getHttpServer() as Server;
    const caller = new AbortController();
    let inner: ServerResponse | undefined;
    const arrived = (request: IncomingMessage, response: ServerResponse) => {
      if (request.url !== "/api/v1/workbooks") return;
      inner = response;
      caller.abort();
    };
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked = () => undefined as void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    // Holding the table keeps the inner handler waiting on its query when the caller leaves.
    const lock = app.database.transaction(async (tx) => {
      await tx.execute(sql`lock table ${workbooks} in access exclusive mode`);
      locked();
      await held;
    });
    await lockTaken;
    server.on("request", arrived);
    try {
      await expect(
        dispatch.get("/api/v1/workbooks", user, { signal: caller.signal }),
      ).rejects.toMatchObject({
        message: "The read was cancelled.",
        status: OPERATION_CANCELLED_STATUS,
      });
      expect(dispatch.waiting).toBe(0);
      if (!inner) throw new Error("The read never reached the API");
      if (!inner.closed) await once(inner, "close");
      expect(inner.writableFinished).toBe(false);
    } finally {
      server.off("request", arrived);
      release();
      await lock;
      dispatch.onApplicationShutdown();
    }
  });

  it("ends a read whose answer passes the size limit with a message to narrow the request", async () => {
    const user = await principal();
    const dispatch = dispatchWith({ maxResponseBytes: 64 });
    try {
      await expect(dispatch.get("/api/v1/workbooks", user)).rejects.toThrow(
        /larger than .* MiB\. Narrow the request, for example with a search term, a page or a smaller pageSize/,
      );
    } finally {
      dispatch.onApplicationShutdown();
    }
  });

  it("passes on a route's own refusal but no server error text or unmatched path", async () => {
    const user = await principal();
    const served = app.module.get(InternalOperationDispatch);
    const missing = crypto.randomUUID();
    await expect(served.get(`/api/v1/workbooks/${missing}/versions`, user)).rejects.toMatchObject({
      status: 404,
      message: `workbook with ID ${missing} not found`,
    });

    const unmatched = "/api/v1/sentinel-unmatched-route";
    const hidden = await served.get(unmatched, user).catch((error: unknown) => error);
    expect(hidden).toBeInstanceOf(HttpException);
    expect(hidden).toMatchObject({ status: 502, message: NO_ANSWER });
    expect(JSON.stringify((hidden as HttpException).getResponse())).not.toContain("sentinel");

    const diagnostic = "sentinel-diagnostic: relation users at db-host-7";
    const failing = createServer((_request, response) => {
      response
        .writeHead(500, { "content-type": "application/json" })
        .end(JSON.stringify({ statusCode: 500, message: diagnostic }));
    });
    const dispatch = new InternalOperationDispatch({
      httpAdapter: { getHttpServer: () => failing },
    } as unknown as HttpAdapterHost);
    try {
      const failed = await dispatch.get("/api/v1/workbooks", user).catch((error: unknown) => error);
      expect(failed).toMatchObject({ status: 502, message: NO_ANSWER });
      expect(JSON.stringify((failed as HttpException).getResponse())).not.toContain("sentinel");
    } finally {
      dispatch.onApplicationShutdown();
    }
  });
});

describe("assistant spike", () => {
  async function turn() {
    const owner = await researcher(`turn-${crypto.randomUUID()}@example.com`);
    const org = await app.personalOrganizationId(owner.id);
    app.sessionLookup.mockImplementation((options) => auth.api.getSession(options));
    const url = new URL("/assistant-spike/stream", await app.application.getUrl());
    const controller = new AbortController();
    const record = vi.spyOn(app.module.get(AssistantTurns), "record");
    return {
      owner,
      org,
      controller,
      record,
      send: () =>
        fetch(url, {
          method: "POST",
          headers: { cookie: owner.cookie, "content-type": "application/json" },
          body: JSON.stringify({ message: "private question", threadId: "private thread" }),
          signal: controller.signal,
        }),
    };
  }

  it("offers the eight reads, tags the verified researcher and sums both model steps", async () => {
    const { owner, org, send, record } = await turn();
    const model = new FakeModel([
      { toolCalls: [{ name: "who_am_i" }] },
      { text: "private response", usage: { inputTokens: 23, outputTokens: 7 } },
    ]);
    const create = vi.spyOn(app.module.get(AssistantModel), "create").mockReturnValue(model);
    const response = await send();
    const turnId = response.headers.get("x-assistant-turn-id");
    const stream = await response.text();
    expect(stream).toContain('"data":{"inputTokens":33,"outputTokens":17}');
    expect(stream).toContain("data: [DONE]");
    expect(create.mock.calls[0]?.[0]).toEqual({
      researcher_id: owner.id,
      organization_id: org,
      turn_id: turnId,
    });
    expect(model.calls[0]?.tools.toSorted()).toEqual([...TOOL_NAMES].sort());
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      turnId,
      tools: ["who_am_i"],
      status: "completed",
      inputTokens: 33,
      outputTokens: 17,
    });
    expect(JSON.stringify(record.mock.calls)).not.toContain("private");
    expect(written.join("")).not.toContain("private question");
  });

  it("executes every offered read through the shared providers", async () => {
    const { owner, send } = await turn();
    const {
      experiment: { id },
    } = await app.createExperiment({ name: "Assistant trial", userId: owner.id });
    await app.store.insert({
      table: "measurements",
      format: "JSONEachRow",
      values: [
        {
          experiment_id: id,
          id: 1,
          user_id: owner.id,
          timestamp: "2026-10-19 13:00:00.000001",
          processed_timestamp: "2026-10-19 13:00:03",
          device_name: "fixture",
          questions_data: {},
          annotations: [],
          _commit_version: 1,
          _commit_timestamp: "2026-10-19 13:00:04",
        },
      ],
    });
    const samples = {
      who_am_i: {},
      search: { query: "Assistant trial" },
      list_experiment_tables: { id },
      read_experiment_rows: { id, tableName: "raw_data" },
      list_experiments: {},
      fetch: { id },
      find_operation: { query: "protocols" },
      call_operation: { name: "protocols.listProtocols", input: {} },
    } satisfies Record<ToolName, Record<string, unknown>>;
    const model = new FakeModel([
      { toolCalls: TOOL_NAMES.map((name) => ({ name, input: samples[name] })) },
      "Done",
    ]);
    vi.spyOn(app.module.get(AssistantModel), "create").mockReturnValue(model);
    const stream = await (await send()).text();
    const chunks = stream
      .split("\n")
      .filter((l) => l.startsWith("data: {"))
      .map((line) =>
        z
          .object({
            type: z.string(),
            toolCallId: z.string().optional(),
            toolName: z.string().optional(),
          })
          .parse(JSON.parse(line.slice(6))),
      );
    const completed = new Set(
      chunks.filter((c) => c.type === "tool-output-available").map((c) => c.toolCallId),
    );
    expect(
      chunks
        .filter((c) => c.type === "tool-input-available" && completed.has(c.toolCallId))
        .map((c) => c.toolName)
        .sort(),
    ).toEqual([...TOOL_NAMES].sort());
    expect(written.join("")).not.toContain("Assistant trial");
  });

  it("sends a tagged Sol request to the test endpoint and redacts a 503", async () => {
    const { owner, org, send, record } = await turn();
    const seen: { tags?: unknown; body?: unknown; dummy?: boolean; path?: string }[] = [];
    const upstream = createServer((req, res) => {
      let body = "";
      req
        .setEncoding("utf8")
        .on("data", (chunk: string) => {
          body += chunk;
        })
        .on("end", () => {
          seen.push({
            path: req.url,
            dummy: req.headers.authorization === "Bearer local-test-only",
            tags: JSON.parse(
              String(req.headers["databricks-ai-gateway-request-tags"] ?? "null"),
            ) as unknown,
            body: JSON.parse(body) as unknown,
          });
          res
            .writeHead(503, { "content-type": "application/json" })
            .end(JSON.stringify({ error: { message: "private diagnostic" } }));
        });
    });
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    const address = upstream.address();
    if (!address || typeof address === "string") throw new Error();
    const before = process.env.ASSISTANT_TEST_MODEL_BASE_URL;
    vi.stubEnv("ASSISTANT_TEST_MODEL_BASE_URL", `http://127.0.0.1:${address.port}`);
    try {
      const response = await send();
      const stream = await response.text();
      const turnId = response.headers.get("x-assistant-turn-id");
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({
        path: "/responses",
        dummy: true,
        tags: { researcher_id: owner.id, organization_id: org, turn_id: turnId },
        body: {
          model: "system.ai.gpt-6-2-sol",
          stream: true,
          store: false,
          reasoning: { effort: "medium" },
          parallel_tool_calls: false,
          include: ["reasoning.encrypted_content"],
        },
      });
      expect(stream).toContain('"type":"error"');
      expect(stream + written.join("")).not.toContain("private diagnostic");
      expect(record.mock.calls[0]?.[0]).toMatchObject({
        turnId,
        status: "failed",
        inputTokens: null,
      });
    } finally {
      vi.stubEnv("ASSISTANT_TEST_MODEL_BASE_URL", before);
      await upstream[Symbol.asyncDispose]();
    }
  });

  it.each(["401", "403"])("denies a tool with test fault %s", async (status) => {
    const { send, owner } = await turn();
    const model = new FakeModel([{ toolCalls: [{ name: "who_am_i" }] }, "Denied"]);
    vi.spyOn(app.module.get(AssistantModel), "create").mockReturnValue(model);
    const before = process.env.ASSISTANT_TEST_TOOL_STATUS;
    vi.stubEnv("ASSISTANT_TEST_TOOL_STATUS", status);
    try {
      const response = await send();
      const stream = await response.text();
      expect(stream).toContain('"type":"tool-output-error"');
      expect(stream).not.toContain(owner.email);
    } finally {
      vi.stubEnv("ASSISTANT_TEST_TOOL_STATUS", before);
    }
  });

  it("aborts model inference on disconnect and records a stopped turn", async () => {
    const { send, controller, record } = await turn();
    const model = new FakeModel([{ text: "a long answer ".repeat(20), chunkDelay: 40 }]);
    vi.spyOn(app.module.get(AssistantModel), "create").mockReturnValue(model);
    const response = await send();
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    let received = "";
    while (reader && !received.includes("text-delta")) {
      const { value, done } = await reader.read();
      if (done) break;
      received += value;
    }
    expect(received).toContain("text-delta");
    controller.abort();
    await vi.waitFor(() =>
      expect(record.mock.calls[0]?.[0]).toMatchObject({ status: "stopped", inputTokens: null }),
    );
    expect(model.calls[0]?.options.abortSignal?.aborted).toBe(true);
  });

  it("cancels the active Postgres tool query on disconnect before a second model call", async () => {
    const { send, controller, record } = await turn();
    const model = new FakeModel([{ toolCalls: [{ name: "list_experiments" }] }, "unwanted"]);
    vi.spyOn(app.module.get(AssistantModel), "create").mockReturnValue(model);
    let signal: AbortSignal | undefined;
    let cancelled = false;
    vi.spyOn(app.module.get(ExperimentRepository), "findPage").mockImplementation(async () => {
      signal = assistantRead.getStore();
      try {
        await app.database.execute(sql`select pg_sleep(8) /*assistant-delay*/`);
      } catch (error) {
        cancelled = signal?.aborted === true;
        throw error;
      }
      throw new Error("Query finished without cancellation");
    });
    const response = await send();
    expect(response.status).toBe(200);
    try {
      await vi.waitFor(async () => {
        const rows = await app.database.execute(
          sql`select 1 from pg_stat_activity where pid <> pg_backend_pid() and state='active' and query like '%assistant-delay%'`,
        );
        expect(rows.length).toBeGreaterThan(0);
        expect(signal).toBeDefined();
      });
    } finally {
      controller.abort();
    }
    await vi.waitFor(() => expect(cancelled).toBe(true));
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      status: "stopped",
      tools: ["list_experiments"],
    });
    expect(model.calls).toHaveLength(1);
  });

  it("runs both agent reads as the signed-in researcher through SessionGuard", async () => {
    const owner = await researcher(`signed-in-${crypto.randomUUID()}@example.com`);
    const other = await app.createTestUser();
    await app.createExperiment({ name: "Mine", userId: owner.id });
    await app.createExperiment({ name: "Private", userId: other });
    app.sessionLookup.mockImplementation((options) => auth.api.getSession(options));
    await app.post("/assistant-spike/read").send({}).expect(401);
    app.sessionLookup.mockClear();
    const response = await app
      .post("/assistant-spike/read")
      .set("Cookie", owner.cookie)
      .send({})
      .expect(201);
    expect(response.body).toMatchObject([
      { toolName: "who_am_i", output: { user: { id: owner.id, email: owner.email } } },
      { toolName: "list_experiments", output: { items: [{ name: "Mine" }] } },
    ]);
    expect(app.sessionLookup).toHaveBeenCalledOnce();
  });

  it("rejects agent calls without an authenticated request", async () => {
    await expect(callTool(app.application, "who_am_i")).rejects.toThrow("Forbidden resource");
    await expect(
      callTool(app.application, "list_papers", {}, { caller: { user: { id: "job" } } }),
    ).rejects.toThrow("Forbidden resource");
  });

  it("runs an agent-only function without Can and keeps it out of MCP tools/list", async () => {
    const owner = await researcher(`library-${crypto.randomUUID()}@example.com`);
    const session = await auth.api.getSession({ headers: new Headers({ cookie: owner.cookie }) });
    const caller = { request: { session, user: session?.user } };
    await expect(callTool(app.application, "who_am_i", {}, { caller })).resolves.toMatchObject({
      user: { id: owner.id },
    });
    await expect(
      callTool(app.application, "list_experiments", { page: 0 }, { caller }),
    ).rejects.toThrow("Invalid input");
    await expect(callTool(app.application, "list_papers", {}, { caller })).resolves.toEqual([
      "Leaf area",
    ]);
    const client = await connectMcpClient(app.application, { token: owner.token });
    try {
      const names = (await client.listTools()).tools.map((t) => t.name);
      expect(names).toContain("who_am_i");
      expect(names).toContain("list_experiments");
      expect(names).not.toContain("list_papers");
    } finally {
      await client.close();
    }
  });

  it("streams a tool step and answer to TanStack ChatClient through fromChatTransport", async () => {
    const owner = await researcher(`stream-${crypto.randomUUID()}@example.com`);
    app.sessionLookup.mockImplementation((options) => auth.api.getSession(options));
    await app.personalOrganizationId(owner.id);
    vi.spyOn(app.module.get(AssistantModel), "create").mockReturnValue(
      new FakeModel([{ toolCalls: [{ name: "who_am_i" }] }, "Signed in"]),
    );
    const transport = new DefaultChatTransport({
      prepareSendMessagesRequest: () => ({ body: { message: "Who am I?" } }),
      api: new URL("/assistant-spike/stream", await app.application.getUrl()).href,
      headers: { cookie: owner.cookie },
    });
    const client = new ChatClient({
      threadId: "library",
      connection: fromChatTransport(transport),
    });
    try {
      await client.sendMessage("Who am I?");
      expect(client.getError()).toBeUndefined();
      const last = client.getMessages().at(-1);
      expect(last?.role).toBe("assistant");
      expect(last?.parts).toContainEqual(
        expect.objectContaining({ type: "text", content: "Signed in" }),
      );
      expect(last?.parts).toContainEqual(
        expect.objectContaining({
          type: "tool-call",
          name: "who_am_i",
          output: expect.objectContaining({
            user: expect.objectContaining({ id: owner.id }) as unknown,
          }) as unknown,
        }),
      );
    } finally {
      client.dispose();
    }
  });
});
